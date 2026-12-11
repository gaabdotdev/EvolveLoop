/**
 * Remaining-time estimate from observed completed/total/elapsed only.
 * No model prose is accepted as an input.
 */

export interface EtaEstimate {
  label: string;
  confidence: "none" | "low";
  remaining_ms?: number;
  low_ms?: number;
  high_ms?: number;
}

export interface EtaInput {
  completed?: number | null;
  total?: number | null;
  elapsed_ms?: number | null;
}

function unusable(value: number | null | undefined): boolean {
  return typeof value !== "number" || !Number.isFinite(value);
}

/** Exact label when the three observed inputs are missing or not usable. */
export const ETA_UNAVAILABLE = "ETA unavailable";

export function estimateEta(input: EtaInput): EtaEstimate {
  const { completed, total, elapsed_ms } = input;
  if (
    unusable(completed) ||
    unusable(total) ||
    unusable(elapsed_ms) ||
    completed! <= 0 ||
    total! <= completed! ||
    elapsed_ms! <= 0
  ) {
    return { label: ETA_UNAVAILABLE, confidence: "none" };
  }
  const remaining = ((total! - completed!) / completed!) * elapsed_ms!;
  const remainingMs = Math.round(remaining);
  const low = Math.round(remaining * 0.5);
  const high = Math.round(remaining * 2);
  return {
    label: `ETA ~${remainingMs} ms (low confidence, ${low}–${high} ms)`,
    confidence: "low",
    remaining_ms: remainingMs,
    low_ms: low,
    high_ms: high,
  };
}
