import { createHash } from "node:crypto";

export interface ParsedProfile {
  name: string;
  description: string;
  extra: Record<string, string>;
  warnings: string[];
  body: string;
  content_hash: string;
}

const AUTHORITY_KEYS = new Set([
  "permissions",
  "tools",
  "sandbox",
  "allow_tools",
  "secrets",
  "policy",
]);

/** Frontmatter is data. Authority keys are recorded as warnings and not granted. */
export function parseProfileMarkdown(text: string): ParsedProfile | null {
  if (!text.startsWith("---")) return null;
  const end = text.indexOf("\n---", 3);
  if (end === -1) return null;
  const raw = text.slice(3, end).replace(/^\r?\n/, "");
  const body = text.slice(end + 4).replace(/^\r?\n/, "");
  const extra: Record<string, string> = {};
  const warnings: string[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const match = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (!match) {
      if (line.trim()) warnings.push(`unparsed_frontmatter:${line.trim().slice(0, 80)}`);
      continue;
    }
    const key = match[1]!;
    let value = match[2]!.trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (AUTHORITY_KEYS.has(key)) {
      warnings.push(`ignored_authority_field:${key}`);
      continue;
    }
    extra[key] = value;
  }
  if (!extra.name?.trim()) return null;
  return {
    name: extra.name.trim(),
    description: (extra.description ?? "").trim(),
    extra,
    warnings,
    body,
    content_hash: createHash("sha256").update(text).digest("hex"),
  };
}

export function profileGrantsTools(): false {
  return false;
}
