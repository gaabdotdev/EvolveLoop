/**
 * V1-ORCH-01 — Optional daemon via Unix Domain Socket.
 * Default path: <workspace>/.evolveloop/runtime.sock
 * Ctrl+D / client disconnect must NOT kill in-flight runs.
 * Multiple thin-client terminals supported.
 */

import {
  createServer,
  createConnection,
  type Server,
  type Socket,
} from "node:net";
import { chmodSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { randomUUID, timingSafeEqual } from "node:crypto";
import {
  ExecutionEventLog,
  type ExecutionEvent,
  type ExecutionEventDraft,
} from "../command-center/execution-events.js";

/**
 * Inbox sync (META-WS-007 / UX §5.5):
 * - Client → server: `inbox_publish` { text, from_client? }
 * - Server → all connected clients: `inbox_event` { text, from_client, id? }
 * Broadcast includes the publisher. The publisher's `request()` waiter consumes
 * that framed reply by `id` (so the local shell need not reprint via onMessage);
 * peers receive `inbox_event` via `onMessage` and print `[Inbox · client-…]`.
 * Ctrl+D / client disconnect still only detaches — runs stay alive.
 *
 * V6.3 command center (optional): when `auth_token` is set, the client must
 * `hello` before any other command. `mode: "monitor"` cannot start, complete,
 * or publish. `subscribe` replays the execution event log. The log is history;
 * it does not own run state. Ctrl+P remains pause in the shell — it is not a
 * palette binding.
 */
export const DAEMON_PROTOCOL_VERSION = 1;

export type DaemonMessage =
  | { type: "ping"; id?: string }
  | { type: "pong"; id?: string; server_id: string }
  | { type: "status"; id?: string }
  | {
      type: "status_ok";
      id?: string;
      server_id: string;
      clients: number;
      runs: number;
      sock_path: string;
    }
  | { type: "run_start"; id?: string; run_id: string }
  | { type: "run_started"; id?: string; run_id: string }
  | { type: "run_complete"; id?: string; run_id: string }
  | { type: "inbox_publish"; id?: string; text: string; from_client?: string }
  | {
      type: "inbox_event";
      id?: string;
      text: string;
      from_client: string;
      ts?: string;
    }
  | { type: "error"; id?: string; message: string }
  | {
      type: "hello";
      id?: string;
      token?: string;
      mode?: "control" | "monitor";
    }
  | {
      type: "hello_ok";
      id?: string;
      protocol_version: number;
      mode: "control" | "monitor";
      client_id: string;
    }
  | { type: "subscribe"; id?: string; after_sequence?: number }
  | {
      type: "subscribe_ok";
      id?: string;
      after_sequence: number;
      replayed: number;
      last_sequence: number;
    }
  | { type: "execution_event"; id?: string; event: ExecutionEvent };

export interface ActiveRun {
  run_id: string;
  started_at: string;
  owner_client_id: string | null;
}

export interface RuntimeExecutorResult {
  status: "completed" | "failed";
  summary: string;
}

interface PersistedRun extends ActiveRun {
  status: "running" | "completed" | "interrupted" | "failed";
}

export interface EvolveDaemonOptions {
  sock_path: string;
  /** Called when a run is tracked (tests can observe). */
  on_run_change?: (runs: ActiveRun[]) => void;
  /**
   * When set, every command except `hello` requires this token.
   * Omitted: legacy unauthenticated socket (existing tests).
   */
  auth_token?: string;
  /** Append-only execution history. Omitted: no event log and `subscribe` fails. */
  event_log?: ExecutionEventLog;
  /**
   * Starts the real executor for `run_start`. Omitted: the run is tracked and
   * persisted, and the caller completes it. A dead process is not resumed.
   */
  executor?: (input: { run_id: string }) => Promise<RuntimeExecutorResult> | RuntimeExecutorResult;
}

export interface EvolveDaemon {
  readonly server_id: string;
  readonly sock_path: string;
  start(): Promise<void>;
  stop(): Promise<void>;
  clientCount(): number;
  activeRuns(): ActiveRun[];
  /** Simulate an in-flight run (also via protocol). */
  trackRun(run_id: string, owner_client_id?: string | null): void;
  completeRun(run_id: string): void;
}

export function defaultRuntimeSockPath(workspace: string): string {
  return join(resolve(workspace), ".evolveloop", "runtime.sock");
}

function encode(msg: DaemonMessage): string {
  return JSON.stringify(msg) + "\n";
}

function tryParseLines(buf: string): { messages: DaemonMessage[]; rest: string } {
  const messages: DaemonMessage[] = [];
  let rest = buf;
  let idx: number;
  while ((idx = rest.indexOf("\n")) >= 0) {
    const line = rest.slice(0, idx).trim();
    rest = rest.slice(idx + 1);
    if (!line) continue;
    try {
      messages.push(JSON.parse(line) as DaemonMessage);
    } catch {
      messages.push({ type: "error", message: "invalid_json" });
    }
  }
  return { messages, rest };
}

function tokenMatches(expected: string, got: unknown): boolean {
  if (typeof got !== "string") return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(got);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function createEvolveDaemon(opts: EvolveDaemonOptions): EvolveDaemon {
  const server_id = `daemon-${randomUUID().slice(0, 8)}`;
  const sock_path = resolve(opts.sock_path);
  const authToken = opts.auth_token;
  const eventLog = opts.event_log;
  const runsPath = join(dirname(sock_path), "runtime-runs.json");
  let server: Server | null = null;
  let runtimeStopped = false;
  const clients = new Map<string, Socket>();
  const runs = new Map<string, ActiveRun>();
  const modes = new Map<string, "control" | "monitor">();
  const subscribers = new Set<string>();

  const notify = () => opts.on_run_change?.([...runs.values()]);

  const publishEvent = (event: ExecutionEvent) => {
    const line = encode({ type: "execution_event", event });
    for (const id of subscribers) {
      const socket = clients.get(id);
      if (!socket) continue;
      try {
        socket.write(line);
      } catch {
        /* ignore broken subscriber */
      }
    }
  };

  if (eventLog) {
    eventLog.onAppend((event) => publishEvent(event));
  }

  const record = (draft: ExecutionEventDraft) => {
    if (!eventLog) return;
    eventLog.append(draft);
  };

  const readPersisted = (): PersistedRun[] => {
    if (!existsSync(runsPath)) return [];
    try {
      const parsed = JSON.parse(readFileSync(runsPath, "utf8")) as { runs?: PersistedRun[] };
      return Array.isArray(parsed.runs) ? parsed.runs : [];
    } catch {
      return [];
    }
  };

  const writePersisted = (rows: PersistedRun[]) => {
    mkdirSync(dirname(runsPath), { recursive: true });
    writeFileSync(runsPath, JSON.stringify({ runs: rows }, null, 2), "utf8");
  };

  const persistActive = () => {
    const previous = readPersisted().filter((row) => row.status !== "running");
    const running: PersistedRun[] = [...runs.values()].map((run) => ({
      ...run,
      status: "running",
    }));
    writePersisted([...previous, ...running]);
  };

  const reconcileInterrupted = () => {
    const rows = readPersisted();
    let changed = false;
    for (const row of rows) {
      if (row.status !== "running") continue;
      row.status = "interrupted";
      changed = true;
      record({
        type: "runtime.recovered",
        summary: `run ${row.run_id} interrupted; the process was not resumed`,
        run_id: row.run_id,
        severity: "warning",
        metadata: { reconciled: "interrupted", started_at: row.started_at },
      });
    }
    if (changed) writePersisted(rows);
  };

  const broadcast = (msg: DaemonMessage) => {
    const line = encode(msg);
    for (const s of clients.values()) {
      try {
        s.write(line);
      } catch {
        /* ignore broken peer */
      }
    }
  };

  const handle = (clientId: string, msg: DaemonMessage, socket: Socket) => {
    const mode = modes.get(clientId);
    if (authToken && msg.type !== "hello" && !mode) {
      socket.write(
        encode({ type: "error", id: msg.id, message: "unauthorized" }),
      );
      return;
    }
    if (
      mode === "monitor" &&
      (msg.type === "run_start" || msg.type === "run_complete" || msg.type === "inbox_publish")
    ) {
      socket.write(
        encode({ type: "error", id: msg.id, message: "monitor_readonly" }),
      );
      return;
    }
    switch (msg.type) {
      case "ping":
        socket.write(encode({ type: "pong", id: msg.id, server_id }));
        break;
      case "status":
        socket.write(
          encode({
            type: "status_ok",
            id: msg.id,
            server_id,
            clients: clients.size,
            runs: runs.size,
            sock_path,
          }),
        );
        break;
      case "run_start": {
        if (runs.has(msg.run_id)) {
          socket.write(encode({ type: "error", id: msg.id, message: "duplicate_execution" }));
          break;
        }
        runs.set(msg.run_id, {
          run_id: msg.run_id,
          started_at: new Date().toISOString(),
          owner_client_id: clientId,
        });
        persistActive();
        notify();
        record({
          type: "run.started",
          summary: "run started",
          run_id: msg.run_id,
          severity: "info",
        });
        socket.write(encode({ type: "run_started", id: msg.id, run_id: msg.run_id }));
        if (opts.executor) {
          const runId = msg.run_id;
          void Promise.resolve()
            .then(() => opts.executor!({ run_id: runId }))
            .then((result) => {
              if (!runs.has(runId)) return;
              runs.delete(runId);
              persistActive();
              notify();
              record({
                type: result.status === "completed" ? "run.completed" : "run.failed",
                summary: result.summary,
                run_id: runId,
                severity: result.status === "completed" ? "info" : "critical",
              });
            })
            .catch((err: unknown) => {
              if (!runs.has(runId)) return;
              runs.delete(runId);
              persistActive();
              notify();
              record({
                type: "run.failed",
                summary: err instanceof Error ? err.message : "executor failed",
                run_id: runId,
                severity: "critical",
              });
            });
        }
        break;
      }
      case "run_complete":
        runs.delete(msg.run_id);
        persistActive();
        notify();
        record({
          type: "run.completed",
          summary: "run completed",
          run_id: msg.run_id,
          severity: "info",
        });
        socket.write(encode({ type: "run_complete", id: msg.id, run_id: msg.run_id }));
        break;
      case "inbox_publish": {
        const text = typeof msg.text === "string" ? msg.text : "";
        if (!text.trim()) {
          socket.write(
            encode({
              type: "error",
              id: msg.id,
              message: "inbox_publish_empty",
            }),
          );
          break;
        }
        // Authoritative from_client is the connected socket id (ignore spoof).
        broadcast({
          type: "inbox_event",
          id: msg.id,
          text,
          from_client: clientId,
          ts: new Date().toISOString(),
        });
        break;
      }
      case "inbox_event":
        // Server→client only; clients must not inject events.
        socket.write(
          encode({
            type: "error",
            id: msg.id,
            message: "inbox_event_client_forbidden",
          }),
        );
        break;
      case "hello": {
        if (authToken && !tokenMatches(authToken, msg.token)) {
          socket.write(
            encode({ type: "error", id: msg.id, message: "unauthorized" }),
          );
          break;
        }
        const requested = msg.mode ?? "control";
        if (requested !== "control" && requested !== "monitor") {
          socket.write(
            encode({ type: "error", id: msg.id, message: "invalid_mode" }),
          );
          break;
        }
        modes.set(clientId, requested);
        socket.write(
          encode({
            type: "hello_ok",
            id: msg.id,
            protocol_version: DAEMON_PROTOCOL_VERSION,
            mode: requested,
            client_id: clientId,
          }),
        );
        break;
      }
      case "subscribe": {
        if (!eventLog) {
          socket.write(
            encode({ type: "error", id: msg.id, message: "event_log_unavailable" }),
          );
          break;
        }
        const after = msg.after_sequence ?? 0;
        if (typeof after !== "number" || !Number.isInteger(after) || after < 0) {
          socket.write(
            encode({ type: "error", id: msg.id, message: "invalid_sequence" }),
          );
          break;
        }
        subscribers.add(clientId);
        const replay = eventLog.replay(after);
        socket.write(
          encode({
            type: "subscribe_ok",
            id: msg.id,
            after_sequence: after,
            replayed: replay.length,
            last_sequence: eventLog.lastSequence(),
          }),
        );
        for (const event of replay) {
          socket.write(encode({ type: "execution_event", event }));
        }
        break;
      }
      case "execution_event":
      case "hello_ok":
      case "subscribe_ok":
        socket.write(
          encode({
            type: "error",
            id: msg.id,
            message: "execution_event_client_forbidden",
          }),
        );
        break;
      default:
        socket.write(encode({ type: "error", id: (msg as { id?: string }).id, message: "unknown_type" }));
    }
  };

  return {
    server_id,
    sock_path,
    async start() {
      mkdirSync(dirname(sock_path), { recursive: true });
      reconcileInterrupted();
      if (existsSync(sock_path)) {
        try {
          unlinkSync(sock_path);
        } catch {
          /* ignore */
        }
      }
      server = createServer((socket) => {
        const clientId = `client-${randomUUID().slice(0, 8)}`;
        clients.set(clientId, socket);
        record({
          type: "client.attached",
          summary: "client attached",
          severity: "info",
          metadata: { client_id: clientId },
        });
        let buf = "";
        let detached = false;
        socket.setEncoding("utf8");
        socket.on("data", (chunk: string) => {
          buf += chunk;
          const parsed = tryParseLines(buf);
          buf = parsed.rest;
          for (const msg of parsed.messages) handle(clientId, msg, socket);
        });
        const detach = () => {
          if (detached) return;
          detached = true;
          clients.delete(clientId);
          subscribers.delete(clientId);
          modes.delete(clientId);
          // Ctrl+D / disconnect: remove client only — do NOT cancel runs
          for (const run of runs.values()) {
            if (run.owner_client_id === clientId) {
              run.owner_client_id = null;
            }
          }
          record({
            type: "client.detached",
            summary: "client detached",
            severity: "info",
            metadata: { client_id: clientId },
          });
          persistActive();
          notify();
        };
        socket.on("close", detach);
        socket.on("error", detach);
      });
      await new Promise<void>((resolveP, reject) => {
        server!.once("error", reject);
        server!.listen(sock_path, () => {
          try {
            chmodSync(sock_path, 0o600);
          } catch {
            /* same-user tests still connect; mode is best-effort */
          }
          resolveP();
        });
      });
      record({
        type: "runtime.started",
        summary: "runtime socket listening",
        severity: "info",
      });
    },
    async stop() {
      if (!runtimeStopped) {
        runtimeStopped = true;
        record({
          type: "runtime.stopped",
          summary: "runtime socket stopped",
          severity: "info",
        });
      }
      for (const s of clients.values()) {
        try {
          s.destroy();
        } catch {
          /* ignore */
        }
      }
      clients.clear();
      await new Promise<void>((resolveP) => {
        if (!server) return resolveP();
        server.close(() => resolveP());
      });
      server = null;
      if (existsSync(sock_path)) {
        try {
          unlinkSync(sock_path);
        } catch {
          /* ignore */
        }
      }
    },
    clientCount() {
      return clients.size;
    },
    activeRuns() {
      return [...runs.values()];
    },
    trackRun(run_id, owner_client_id = null) {
      runs.set(run_id, {
        run_id,
        started_at: new Date().toISOString(),
        owner_client_id,
      });
      persistActive();
      notify();
    },
    completeRun(run_id) {
      runs.delete(run_id);
      persistActive();
      notify();
    },
  };
}

export type DaemonMessageHandler = (msg: DaemonMessage) => void;

export interface EvolveDaemonClient {
  readonly sock_path: string;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  request(msg: DaemonMessage, timeoutMs?: number): Promise<DaemonMessage>;
  /** Subscribe to unsolicited frames (e.g. peer `inbox_event`). Returns unsubscribe. */
  onMessage(handler: DaemonMessageHandler): () => void;
  /** Publish conversational text; resolves when own `inbox_event` (same id) returns. */
  publishInbox(text: string, timeoutMs?: number): Promise<DaemonMessage>;
  /** Half-close write side (simulates Ctrl+D) without destroying peer runs. */
  sendEof(): void;
  hello(
    token?: string,
    mode?: "control" | "monitor",
    timeoutMs?: number,
  ): Promise<DaemonMessage>;
  subscribe(afterSequence?: number, timeoutMs?: number): Promise<DaemonMessage>;
}

export function createEvolveDaemonClient(sock_path: string): EvolveDaemonClient {
  let socket: Socket | null = null;
  let buf = "";
  const waiters: Array<{
    match: (m: DaemonMessage) => boolean;
    resolve: (m: DaemonMessage) => void;
    reject: (e: Error) => void;
    timer: NodeJS.Timeout;
  }> = [];
  const listeners = new Set<DaemonMessageHandler>();

  const dispatch = (msg: DaemonMessage) => {
    const idx = waiters.findIndex((w) => w.match(msg));
    if (idx >= 0) {
      const w = waiters.splice(idx, 1)[0]!;
      clearTimeout(w.timer);
      w.resolve(msg);
      // Publisher's matching inbox_event is consumed by the waiter — peers still
      // get their own copy via broadcast; do not fan-out to local onMessage.
      return;
    }
    for (const h of listeners) {
      try {
        h(msg);
      } catch {
        /* ignore listener errors */
      }
    }
  };

  return {
    sock_path: resolve(sock_path),
    async connect() {
      socket = createConnection(resolve(sock_path));
      socket.setEncoding("utf8");
      await new Promise<void>((resolveP, reject) => {
        socket!.once("connect", () => resolveP());
        socket!.once("error", reject);
      });
      socket.on("data", (chunk: string) => {
        buf += chunk;
        const parsed = tryParseLines(buf);
        buf = parsed.rest;
        for (const msg of parsed.messages) dispatch(msg);
      });
    },
    async disconnect() {
      if (!socket) return;
      const s = socket;
      socket = null;
      listeners.clear();
      await new Promise<void>((resolveP) => {
        s.end(() => {
          s.destroy();
          resolveP();
        });
      });
    },
    onMessage(handler) {
      listeners.add(handler);
      return () => {
        listeners.delete(handler);
      };
    },
    publishInbox(text, timeoutMs = 3000) {
      return this.request({ type: "inbox_publish", text }, timeoutMs);
    },
    sendEof() {
      socket?.end();
    },
    hello(token, mode = "control", timeoutMs = 3000) {
      return this.request({ type: "hello", token, mode }, timeoutMs);
    },
    subscribe(afterSequence = 0, timeoutMs = 3000) {
      return this.request({ type: "subscribe", after_sequence: afterSequence }, timeoutMs);
    },
    request(msg, timeoutMs = 3000) {
      if (!socket) return Promise.reject(new Error("not_connected"));
      const id = msg.id ?? randomUUID().slice(0, 8);
      const payload = { ...msg, id } as DaemonMessage;
      return new Promise<DaemonMessage>((resolveP, reject) => {
        const timer = setTimeout(() => {
          const i = waiters.findIndex((w) => w.timer === timer);
          if (i >= 0) waiters.splice(i, 1);
          reject(new Error("timeout"));
        }, timeoutMs);
        waiters.push({
          match: (m) => {
            const mid = (m as { id?: string }).id;
            if (mid === id) return true;
            // Only match bare errors that carry this request id (avoid stealing
            // peer inbox_event / unrelated frames).
            return m.type === "error" && mid === id;
          },
          resolve: resolveP,
          reject,
          timer,
        });
        socket!.write(encode(payload));
      });
    },
  };
}
