/**
 * V5.1 M06 — Sensitive Data Redaction.
 * Redige credenciais, tokens, segredos e chaves de API antes de persistir evidências ou logs.
 */

const SENSITIVE_KEY_PATTERN = /(?:api_key|api-key|secret|password|credential|private_key|token|auth)/i;
const BEARER_PATTERN = /Bearer\s+([a-zA-Z0-9_\-\.]+)/gi;
const API_KEY_PREFIX_PATTERN = /(?:sk-[a-zA-Z0-9_\-\.]{10,}|ghp_[a-zA-Z0-9]{10,})/gi;
const KEY_VAL_SECRET_PATTERN = /(token|secret|password|api_key|apikey)=(?!\[REDACTED)(?:[^\s&]+)/gi;

export function redactSensitiveData(val: unknown): unknown {
  if (val === null || val === undefined) return val;

  if (typeof val === "string") {
    let s = val.replace(BEARER_PATTERN, "Bearer [REDACTED_AUTH_TOKEN]");
    s = s.replace(API_KEY_PREFIX_PATTERN, "[REDACTED_API_KEY]");
    s = s.replace(KEY_VAL_SECRET_PATTERN, "$1=[REDACTED]");
    return s;
  }

  if (Array.isArray(val)) {
    return val.map(redactSensitiveData);
  }

  if (typeof val === "object") {
    const res: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k) && typeof v === "string") {
        res[k] = v.startsWith("Bearer ") ? "Bearer [REDACTED]" : "[REDACTED]";
      } else {
        res[k] = redactSensitiveData(v);
      }
    }
    return res;
  }

  return val;
}
