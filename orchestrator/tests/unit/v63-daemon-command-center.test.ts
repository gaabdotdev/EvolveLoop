import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ExecutionEventLog, type ExecutionEvent } from "../../src/v3/command-center/index.js";
import {
  createEvolveDaemon,
  createEvolveDaemonClient,
  type DaemonMessage,
} from "../../src/v3/daemon/index.js";

async function waitFor(predicate: () => boolean): Promise<void> {
  const deadline = Date.now() + 1000;
  while (!predicate() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe("V6.3 daemon command center", () => {
  let tmp: string;
  const daemons: Array<{ stop: () => Promise<void> }> = [];

  afterEach(async () => {
    for (const daemon of daemons.splice(0)) await daemon.stop();
    if (tmp) await fs.rm(tmp, { recursive: true, force: true });
  });

  it("authenticates, keeps monitor read-only, replays, and survives client detach", async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), "v63-daemon-"));
    const sockPath = path.join(tmp, "runtime.sock");
    const log = new ExecutionEventLog(path.join(tmp, "events.jsonl"));
    const daemon = createEvolveDaemon({
      sock_path: sockPath,
      auth_token: "local-test-token",
      event_log: log,
    });
    daemons.push(daemon);
    await daemon.start();
    expect((await fs.stat(sockPath)).mode & 0o777).toBe(0o600);

    const anon = createEvolveDaemonClient(sockPath);
    await anon.connect();
    expect(await anon.request({ type: "ping" })).toMatchObject({
      type: "error",
      message: "unauthorized",
    });
    expect(await anon.hello("wrong-token")).toMatchObject({
      type: "error",
      message: "unauthorized",
    });

    const monitor = createEvolveDaemonClient(sockPath);
    await monitor.connect();
    const hello = await monitor.hello("local-test-token", "monitor");
    expect(hello.type).toBe("hello_ok");
    if (hello.type === "hello_ok") expect(hello.protocol_version).toBe(1);
    expect(await monitor.request({ type: "run_start", run_id: "run-1" })).toMatchObject({
      type: "error",
      message: "monitor_readonly",
    });

    const control = createEvolveDaemonClient(sockPath);
    await control.connect();
    expect((await control.hello("local-test-token", "control")).type).toBe("hello_ok");
    expect((await control.request({ type: "run_start", run_id: "run-1" })).type).toBe(
      "run_started",
    );

    const seen: ExecutionEvent[] = [];
    monitor.onMessage((message: DaemonMessage) => {
      if (message.type === "execution_event") seen.push(message.event);
    });
    const subscribed = await monitor.subscribe(0);
    expect(subscribed.type).toBe("subscribe_ok");
    if (subscribed.type !== "subscribe_ok") return;
    await waitFor(() => seen.length >= subscribed.replayed);
    expect(seen.some((event) => event.type === "run.started" && event.run_id === "run-1")).toBe(
      true,
    );
    expect(seen.some((event) => event.type === "run.completed")).toBe(false);

    const sample = seen.find((event) => event.type === "run.started");
    expect(sample).toBeTruthy();
    expect(
      await control.request({ type: "execution_event", event: sample! }),
    ).toMatchObject({ type: "error", message: "execution_event_client_forbidden" });

    control.sendEof();
    await control.disconnect().catch(() => undefined);
    const deadline = Date.now() + 1000;
    while (
      daemon.activeRuns().find((run) => run.run_id === "run-1")?.owner_client_id != null &&
      Date.now() < deadline
    ) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(daemon.activeRuns().some((run) => run.run_id === "run-1")).toBe(true);

    const cursor = log.lastSequence();
    expect(await monitor.request({ type: "run_complete", run_id: "run-1" })).toMatchObject({
      type: "error",
      message: "monitor_readonly",
    });
    const still = createEvolveDaemonClient(sockPath);
    await still.connect();
    await still.hello("local-test-token", "control");
    expect((await still.request({ type: "run_complete", run_id: "run-1" })).type).toBe(
      "run_complete",
    );
    const tail = log.replay(cursor);
    expect(tail.some((event) => event.type === "run.completed")).toBe(true);
    expect(tail.some((event) => event.type === "run.started")).toBe(false);

    await anon.disconnect();
    await monitor.disconnect();
    await still.disconnect();
    await daemon.stop();
    const all = log.replay(0);
    expect(all.map((event) => event.sequence)).toEqual(all.map((_, index) => index + 1));
    expect(all.some((event) => event.type === "runtime.started")).toBe(true);
    expect(all.some((event) => event.type === "runtime.stopped")).toBe(true);
    expect(all.some((event) => event.type === "client.detached")).toBe(true);
    expect(JSON.stringify(all)).not.toContain("local-test-token");
  });
});
