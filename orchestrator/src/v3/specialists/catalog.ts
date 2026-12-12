import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseProfileMarkdown } from "./parse.js";

export interface SpecialistL0 {
  id: string;
  name: string;
  division: string;
  description: string;
  tags: string[];
  source_path: string;
  content_hash: string;
  origin: "vendored" | "custom";
  status: "active" | "incompatible";
  warnings: string[];
}

export interface SpecialistL1 extends SpecialistL0 {
  competencies: string[];
  responsibilities: string[];
  deliverables: string[];
}

export interface SpecialistL2 extends SpecialistL1 {
  body: string;
}

export interface RunbookPreset {
  slug: string;
  title: string;
  summary: string;
  groups: Array<{ group: string; activation: string; agents: string[] }>;
  missing_slugs: string[];
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, "utf-8")) as unknown;
}

export function defaultVendoredRoot(): string {
  return fileURLToPath(new URL("../../../third_party/agency-agents/", import.meta.url));
}

function divisionNames(root: string): string[] {
  const path = join(root, "divisions.json");
  if (!existsSync(path)) return [];
  const parsed = readJson(path) as { divisions?: Record<string, unknown> };
  return Object.keys(parsed.divisions ?? {});
}

function walkMarkdown(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const stat = statSync(path);
    if (stat.isDirectory()) out.push(...walkMarkdown(path));
    else if (name.endsWith(".md")) out.push(path);
  }
  return out;
}

function tagsFor(division: string, id: string, description: string): string[] {
  const parts = new Set<string>();
  parts.add(division);
  for (const piece of id.split("-")) {
    if (piece.length > 2) parts.add(piece);
  }
  for (const word of description.toLowerCase().split(/[^a-z0-9]+/)) {
    if (word.length > 4) parts.add(word);
  }
  return [...parts].slice(0, 24);
}

function loadDir(root: string, origin: SpecialistL0["origin"], divisions: string[]): SpecialistL0[] {
  const files = walkMarkdown(root).filter((path) => {
    const rel = relative(root, path);
    const top = rel.split(/[\\/]/)[0] ?? "";
    if (origin === "custom") return true;
    return divisions.includes(top);
  });
  const byId = new Map<string, SpecialistL0>();
  for (const path of files) {
    const text = readFileSync(path, "utf-8");
    const parsed = parseProfileMarkdown(text);
    if (!parsed) continue;
    const rel = relative(root, path);
    const id = rel.split(/[\\/]/).pop()!.replace(/\.md$/, "");
    const division = origin === "custom" ? "custom" : (rel.split(/[\\/]/)[0] ?? "custom");
    const entry: SpecialistL0 = {
      id,
      name: parsed.name,
      division,
      description: parsed.description,
      tags: tagsFor(division, id, parsed.description),
      source_path: path,
      content_hash: parsed.content_hash,
      origin,
      status: "active",
      warnings: parsed.warnings,
    };
    const previous = byId.get(id);
    if (previous) {
      entry.status = "incompatible";
      entry.warnings = [...entry.warnings, `duplicate_slug:${id}`];
    }
    byId.set(id, entry);
  }
  return [...byId.values()];
}

export function loadCatalog(opts: {
  vendored_root?: string;
  custom_root?: string;
}): SpecialistL0[] {
  const vendored = opts.vendored_root ?? defaultVendoredRoot();
  const divisions = divisionNames(vendored);
  const base = loadDir(vendored, "vendored", divisions);
  const custom = opts.custom_root ? loadDir(opts.custom_root, "custom", []) : [];
  const merged = new Map(base.filter((row) => row.status === "active").map((row) => [row.id, row]));
  for (const row of base.filter((row) => row.status !== "active")) merged.set(row.id, row);
  for (const row of custom) merged.set(row.id, row);
  return [...merged.values()].sort((a, b) => a.id.localeCompare(b.id));
}

export function searchCatalog(catalog: SpecialistL0[], query: string, division?: string): SpecialistL0[] {
  const tokens = query.toLowerCase().split(/[^a-z0-9]+/).filter((token) => token.length > 2);
  return catalog.filter((row) => {
    if (row.status !== "active") return false;
    if (division && row.division !== division) return false;
    if (tokens.length === 0) return true;
    const hay = `${row.id} ${row.name} ${row.description} ${row.tags.join(" ")}`.toLowerCase();
    return tokens.some((token) => hay.includes(token));
  });
}

function sectionLines(body: string, heading: string): string[] {
  const lines = body.split(/\r?\n/);
  const start = lines.findIndex((line) => line.toLowerCase().includes(heading.toLowerCase()));
  if (start === -1) return [];
  const out: string[] = [];
  for (const line of lines.slice(start + 1, start + 30)) {
    if (line.startsWith("#")) break;
    const bullet = line.replace(/^[-*]\s+/, "").trim();
    if (bullet.startsWith("-") || line.trim().startsWith("-") || line.trim().startsWith("*")) {
      out.push(bullet.replace(/^[-*]\s+/, ""));
    }
  }
  return out.filter(Boolean).slice(0, 8);
}

export function loadSpecialistL1(entry: SpecialistL0): SpecialistL1 {
  const text = readFileSync(entry.source_path, "utf-8");
  const parsed = parseProfileMarkdown(text);
  const body = parsed?.body ?? "";
  return {
    ...entry,
    competencies: tagsFor(entry.division, entry.id, entry.description).slice(0, 8),
    responsibilities: sectionLines(body, "mission"),
    deliverables: sectionLines(body, "deliverable"),
  };
}

export function loadSpecialistL2(entry: SpecialistL0): SpecialistL2 {
  const summary = loadSpecialistL1(entry);
  const text = readFileSync(entry.source_path, "utf-8");
  const parsed = parseProfileMarkdown(text);
  return { ...summary, body: parsed?.body ?? "" };
}

export function loadRunbooks(root: string, catalog: SpecialistL0[]): RunbookPreset[] {
  const path = join(root, "strategy", "runbooks.json");
  if (!existsSync(path)) return [];
  const parsed = readJson(path) as {
    runbooks?: Array<{
      slug: string;
      title: string;
      summary?: string;
      roster?: Array<{ group: string; activation: string; agents: string[] }>;
    }>;
  };
  const ids = new Set(catalog.filter((row) => row.status === "active").map((row) => row.id));
  return (parsed.runbooks ?? []).map((book) => {
    const groups = (book.roster ?? []).map((group) => ({
      group: group.group,
      activation: group.activation,
      agents: group.agents,
    }));
    const missing = groups.flatMap((group) => group.agents.filter((id) => !ids.has(id)));
    return {
      slug: book.slug,
      title: book.title,
      summary: book.summary ?? "",
      groups,
      missing_slugs: missing,
    };
  });
}

export function catalogFingerprint(catalog: SpecialistL0[]): string {
  const material = catalog.map((row) => `${row.id}:${row.content_hash}`).join("\n");
  return createHash("sha256").update(material).digest("hex");
}

export function resolveCatalogRoot(root: string): string {
  return resolve(root);
}
