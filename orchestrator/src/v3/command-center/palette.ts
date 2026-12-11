/**
 * Command palette filter.
 *
 * Ctrl+P is already pause/resume in the evolve shell. The palette shortcut
 * reserved here is Ctrl+K. The shell does not bind Ctrl+K yet; this module
 * only decides which commands are visible for a query.
 */

export const COMMAND_PALETTE_SHORTCUT = "ctrl+k";
export const PAUSE_SHORTCUT = "ctrl+p";

export interface PaletteItem {
  id: string;
  label: string;
  /** Unavailable commands are omitted. They are not shown as if they worked. */
  available: boolean;
}

export function filterPalette(items: readonly PaletteItem[], query: string): PaletteItem[] {
  const needle = query.trim().toLowerCase();
  const visible: PaletteItem[] = [];
  for (const item of items) {
    if (!item.available) continue;
    if (!needle) {
      visible.push(item);
      continue;
    }
    const hay = `${item.id} ${item.label}`.toLowerCase();
    if (hay.includes(needle)) visible.push(item);
  }
  return visible;
}
