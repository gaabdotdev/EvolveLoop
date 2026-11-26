/**
 * V5.1 M02 — Secret handling: env/file pointers only; redact for logs/reports.
 */

import type { SecretRef } from "./types.js";

const SECRET_NAME_RE = /key|token|secret|password|credential|auth|api[_-]?key/i;

/** True if a config key name looks secret-bearing. */
export function looksLikeSecretKey(name: string): boolean {
  return SECRET_NAME_RE.test(name);
}

/** Validate that a secret entry is a pointer, never a raw value. */
export function validateSecretRef(
  key: string,
  raw: unknown,
  file: string,
): { ref?: SecretRef; error?: string } {
  if (raw == null) return { error: `${key}: null` };
  if (typeof raw === "string") {
    // Bare string in config is forbidden (would be a leaked secret or ambiguous).
    return {
      error: `${key}: raw string forbidden — use { kind: "env", name: "VAR" } (file=${file})`,
    };
  }
  if (typeof raw !== "object" || Array.isArray(raw)) {
    return { error: `${key}: must be SecretRef object` };
  }
  const o = raw as Record<string, unknown>;
  if (o.kind === "env") {
    if (typeof o.name !== "string" || !o.name.trim()) {
      return { error: `${key}: env SecretRef requires non-empty name` };
    }
    if (looksLikeSecretKey(String(o.name)) === false && o.name.length < 2) {
      return { error: `${key}: env name too short` };
    }
    return { ref: { kind: "env", name: o.name.trim() } };
  }
  if (o.kind === "file_pointer") {
    if (typeof o.path !== "string" || !o.path.trim()) {
      return { error: `${key}: file_pointer requires path` };
    }
    return {
      ref: {
        kind: "file_pointer",
        path: o.path.trim(),
        description:
          typeof o.description === "string" ? o.description : undefined,
      },
    };
  }
  return {
    error: `${key}: unknown SecretRef.kind — use "env" | "file_pointer"`,
  };
}

/** Presence metadata only — never the value. */
export function secretPresence(ref: SecretRef): {
  present: boolean;
  kind: SecretRef["kind"];
  pointer: string;
} {
  if (ref.kind === "env") {
    const v = process.env[ref.name];
    return {
      present: v != null && v.length > 0,
      kind: "env",
      pointer: `env:${ref.name}`,
    };
  }
  return {
    present: false, // file existence checked by caller if needed; default metadata-only
    kind: "file_pointer",
    pointer: `file:${ref.path}`,
  };
}

/** Redact secret-looking substrings for log-safe output. */
export function redactSecrets(text: string): string {
  return text
    .replace(/(Bearer\s+)[^\s]+/gi, "$1***")
    .replace(
      /((?:api[_-]?key|token|secret|password|credential)\s*[=:]\s*)([^\s,;"']+)/gi,
      "$1***",
    )
    .replace(/\bsk-[a-zA-Z0-9_-]{8,}\b/g, "sk-***")
    .replace(/\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, "$1_***")
    .replace(/\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, "jwt-***");
}

/** Deep-clone object replacing any string values under secret-like keys. */
export function redactConfigForReport(input: unknown): unknown {
  if (input == null) return input;
  if (typeof input === "string") return redactSecrets(input);
  if (Array.isArray(input)) return input.map(redactConfigForReport);
  if (typeof input === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (looksLikeSecretKey(k) && typeof v === "string") {
        out[k] = v.length > 0 ? "***" : "";
        continue;
      }
      out[k] = redactConfigForReport(v);
    }
    return out;
  }
  return input;
}
