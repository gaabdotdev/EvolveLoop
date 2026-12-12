/**
 * Text projection of a Command Center snapshot.
 * Lines come only from the snapshot. Empty collections stay empty.
 */

import { filterPalette, type PaletteItem } from "./palette.js";
import type { TerminalDensity } from "./layout-density.js";
import { formatTimeline } from "./timeline.js";
import type { CommandCenterSnapshot } from "./snapshot.js";

export const COMMAND_CENTER_AREAS = [
  "dashboard",
  "execution",
  "observability",
  "workspace",
  "configuration",
] as const;

export type CommandCenterArea = (typeof COMMAND_CENTER_AREAS)[number];

export interface CenterLine {
  text: string;
  tone: "text" | "muted" | "accent" | "warn" | "danger";
}

export function commandCenterPalette(snapshot: CommandCenterSnapshot, paused: boolean): PaletteItem[] {
  return [
    { id: "area:dashboard", label: "Abrir Dashboard", available: true },
    { id: "area:execution", label: "Abrir Execution", available: true },
    { id: "area:observability", label: "Abrir Observability", available: true },
    { id: "area:workspace", label: "Abrir Workspace", available: true },
    { id: "area:configuration", label: "Abrir Configuration", available: true },
    { id: "pause", label: "Pausar execução", available: !paused },
    { id: "resume", label: "Retomar execução", available: paused },
    {
      id: "monitor",
      label: "Monitor da sessão",
      available: snapshot.runtime_socket,
    },
  ];
}

function line(text: string, tone: CenterLine["tone"] = "text"): CenterLine {
  return { text, tone };
}

function body(snapshot: CommandCenterSnapshot, area: CommandCenterArea, query: string): CenterLine[] {
  const needle = query.trim().toLowerCase();
  const keep = (text: string) => !needle || text.toLowerCase().includes(needle);
  if (area === "dashboard") {
    const rows = [
      line(`Runtime socket: ${snapshot.runtime_socket ? "presente" : "ausente"}`, snapshot.runtime_socket ? "accent" : "muted"),
      line(`Sessão: ${snapshot.session_state ?? "sem sessão MSO"}`),
      line(snapshot.session_message, "muted"),
      line(`Agentes: ${snapshot.agents.length}`),
      line(`Tokens MSO: ${snapshot.tokens_mso}`, snapshot.tokens_mso === "indisponível" ? "muted" : "text"),
      line(`Tokens workers: ${snapshot.tokens_workers}`, snapshot.tokens_workers === "indisponível" ? "muted" : "text"),
      line(snapshot.eta_label, snapshot.eta_label === "ETA unavailable" ? "muted" : "warn"),
    ];
    if (snapshot.agents.length === 0) {
      rows.push(line("Nenhum agente registado nesta workspace.", "muted"));
    } else {
      for (const agent of snapshot.agents.slice(0, 8)) {
        rows.push(line(`${agent.id}  ${agent.role}  ${agent.state}${agent.task_id ? `  ${agent.task_id}` : ""}`));
      }
    }
    return rows.filter((row) => keep(row.text));
  }
  if (area === "execution") {
    if (snapshot.events.length === 0) {
      return [line("Nenhum evento persistido nesta workspace.", "muted")].filter((row) => keep(row.text));
    }
    return formatTimeline(snapshot.events)
      .flatMap((block) => block.split("\n"))
      .map((text) => line(text, "text"))
      .filter((row) => keep(row.text));
  }
  if (area === "observability") {
    return [
      line(`Tokens MSO: ${snapshot.tokens_mso}`),
      line(`Tokens workers: ${snapshot.tokens_workers}`),
      line(snapshot.eta_label),
      line("CPU, RAM, GPU e custo em USD: indisponível neste ecrã.", "muted"),
    ].filter((row) => keep(row.text));
  }
  if (area === "workspace") {
    const rows: CenterLine[] = [];
    if (snapshot.git_error) rows.push(line(snapshot.git_error, "warn"));
    else rows.push(line(`Branch: ${snapshot.branch ?? "desconhecida"}`));
    if (!snapshot.git_error && snapshot.git_status.length === 0) {
      rows.push(line("Working tree limpa.", "muted"));
    }
    for (const status of snapshot.git_status) rows.push(line(status));
    return rows.filter((row) => keep(row.text));
  }
  const rows = [
    line(snapshot.providers || "Providers: indisponível"),
    line(`Handles: ${snapshot.handles_enabled ? "ON" : "OFF"}`),
    line(
      snapshot.pending_approvals == null
        ? "Fila de aprovação: não carregada"
        : `Aprovações pendentes: ${snapshot.pending_approvals}`,
      "muted",
    ),
  ];
  for (const item of snapshot.attention) {
    rows.push(line(`${item.kind}: ${item.summary}`, item.kind === "critical" ? "danger" : "warn"));
  }
  return rows.filter((row) => keep(row.text));
}

export function renderCommandCenterLines(input: {
  snapshot: CommandCenterSnapshot;
  area: CommandCenterArea;
  density: TerminalDensity;
  nav: boolean;
  paletteOpen: boolean;
  query: string;
  paused: boolean;
}): CenterLine[] {
  const tabs = "1 Dashboard  2 Execution  3 Observability  4 Workspace  5 Config";
  const header = [
    line("EVOLVELOOP COMMAND CENTER", "accent"),
    line(input.density === "minimal" ? input.area : tabs, "muted"),
  ];
  const filtered = body(input.snapshot, input.area, input.paletteOpen ? "" : input.query);
  const content = input.density === "minimal" ? filtered.slice(0, 4) : filtered;
  const help = input.nav
    ? line("1–5 áreas · / filtrar · Esc volta ao prompt · Ctrl+P continua pausa", "muted")
    : line("Ctrl+K navega o Command Center · Ctrl+P pausa · a task escreve-se no prompt", "muted");
  const lines = [...header, ...content, help];
  if (!input.paletteOpen) return lines;
  const visible = filterPalette(commandCenterPalette(input.snapshot, input.paused), input.query);
  lines.push(line(`COMMAND PALETTE  ${input.query}`, "accent"));
  if (visible.length === 0) lines.push(line("Nenhum comando disponível para este filtro.", "muted"));
  for (const item of visible) lines.push(line(item.label));
  return lines;
}
