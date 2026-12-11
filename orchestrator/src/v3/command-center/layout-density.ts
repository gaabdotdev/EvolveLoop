/**
 * V6.3 density choice. Independent from `resolveLayoutMode` in the Ink TUI,
 * which still owns the current narrow/short stacking. This helper is not
 * applied to Ink yet.
 */

export type TerminalDensity = "full" | "compact" | "minimal";

export function resolveTerminalDensity(
  columns: number | null | undefined,
  rows: number | null | undefined,
  override?: TerminalDensity | null,
): TerminalDensity {
  if (override === "full" || override === "compact" || override === "minimal") return override;
  const cols = typeof columns === "number" && columns > 0 ? Math.floor(columns) : 80;
  const height = typeof rows === "number" && rows > 0 ? Math.floor(rows) : 24;
  if (cols < 40 || height < 8) return "minimal";
  if (cols < 72 || height < 16) return "compact";
  return "full";
}
