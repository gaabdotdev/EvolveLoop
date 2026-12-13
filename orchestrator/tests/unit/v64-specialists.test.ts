/**
 * V6.4 specialist catalog. Profiles are data. They do not grant tools or accept delivery.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { handleV64Surface } from "../../src/cli/v64-surface.js";
import {
  catalogFingerprint,
  composeTeam,
  defaultVendoredRoot,
  importAgencySource,
  loadCatalog,
  loadRunbooks,
  loadSpecialistL2,
  parseProfileMarkdown,
  profileGrantsTools,
} from "../../src/v3/specialists/index.js";

const PROFILE = `---
name: Backend Architect
description: Designs service boundaries and authentication.
tools: shell
permissions: write
---
# Backend Architect
## Your Core Mission
- Keep the API small
## Deliverables
- A short design note
`;

describe("V6.4 specialists", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  function scratch(): string {
    const dir = mkdtempSync(join(tmpdir(), "v64-spec-"));
    dirs.push(dir);
    return dir;
  }

  function writeProfile(root: string, relative: string, body = PROFILE): void {
    const path = join(root, relative);
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, body);
  }

  it("drops authority fields and never grants tools", () => {
    const parsed = parseProfileMarkdown(PROFILE);
    expect(parsed?.name).toBe("Backend Architect");
    expect(parsed?.warnings).toContain("ignored_authority_field:tools");
    expect(parsed?.warnings).toContain("ignored_authority_field:permissions");
    expect(parsed?.extra.tools).toBeUndefined();
    expect(profileGrantsTools()).toBe(false);
  });

  it("imports division profiles once and ignores conversion output", () => {
    const source = scratch();
    const dest = scratch();
    writeFileSync(join(source, "LICENSE"), "MIT\n");
    writeFileSync(join(source, "divisions.json"), JSON.stringify({ divisions: { engineering: {}, testing: {} } }));
    mkdirSync(join(source, "strategy"), { recursive: true });
    writeFileSync(join(source, "strategy", "runbooks.json"), JSON.stringify({ runbooks: [] }));
    writeProfile(source, "engineering/engineering-backend-architect.md");
    writeProfile(source, "integrations/not-a-division.md", PROFILE.replace("Backend Architect", "Converted"));
    const first = importAgencySource(source, dest);
    const second = importAgencySource(source, dest);
    expect(first.copied).toBe(4);
    expect(second.copied).toBe(0);
    expect(second.unchanged).toBe(4);
    expect(readFileSync(join(dest, "engineering", "engineering-backend-architect.md"), "utf-8")).toContain("Backend Architect");
    expect(() => readFileSync(join(dest, "integrations", "not-a-division.md"), "utf-8")).toThrow();
  });

  it("marks a duplicate slug incompatible and refuses a weak objective", () => {
    const root = scratch();
    writeFileSync(join(root, "divisions.json"), JSON.stringify({ divisions: { engineering: {}, testing: {} } }));
    writeProfile(root, "engineering/foo.md");
    writeProfile(root, "testing/foo.md", PROFILE.replace("Backend Architect", "Other Architect"));
    const catalog = loadCatalog({ vendored_root: root });
    expect(catalog.find((row) => row.id === "foo")?.status).toBe("incompatible");
    const weak = composeTeam({
      objective: "paint the bikeshed",
      catalog: [
        {
          id: "engineering-backend-architect",
          name: "Backend Architect",
          division: "engineering",
          description: "Designs service boundaries and authentication.",
          tags: ["engineering"],
          source_path: "x",
          content_hash: "abc",
          origin: "vendored",
          status: "active",
          warnings: [],
        },
      ],
    });
    expect(weak.members).toEqual([]);
    expect(weak.justification).toMatch(/threshold/);
  });

  it("activates only the always group of a preset and stays under the cap", () => {
    const catalog = ["one", "two", "three", "four"].map((id) => ({
      id,
      name: id,
      division: "engineering",
      description: "worker",
      tags: [],
      source_path: id,
      content_hash: id,
      origin: "vendored" as const,
      status: "active" as const,
      warnings: [],
    }));
    const plan = composeTeam({
      objective: "ship the feature",
      catalog,
      max_members: 3,
      preset: {
        slug: "demo",
        title: "Demo",
        summary: "",
        missing_slugs: [],
        groups: [
          { group: "core", activation: "always", agents: ["one", "two", "three", "four"] },
          { group: "later", activation: "week 3+", agents: ["one"] },
        ],
      },
    });
    expect(plan.members.map((member) => member.profile_id)).toEqual(["one", "two", "three"]);
    expect(plan.rejected.some((row) => row.reason === "over_agentization_cap")).toBe(true);
    expect(plan.rejected.some((row) => row.reason.includes("week 3+"))).toBe(true);
    expect("body" in plan.members[0]!).toBe(false);
  });

  it("loads the vendored corpus at L0 and selects far less than the full bodies", () => {
    const root = defaultVendoredRoot();
    const catalog = loadCatalog({ vendored_root: root });
    const active = catalog.filter((row) => row.status === "active" && row.origin === "vendored");
    expect(active).toHaveLength(283);
    expect(new Set(active.map((row) => row.id)).size).toBe(283);
    const books = loadRunbooks(root, catalog);
    expect(books.map((book) => book.slug).sort()).toEqual([
      "enterprise-feature",
      "incident-response",
      "marketing-campaign",
      "startup-mvp",
    ]);
    expect(books.every((book) => book.missing_slugs.length === 0)).toBe(true);
    const plan = composeTeam({
      objective: "backend architect authentication",
      catalog,
      max_members: 2,
    });
    expect(plan.members.length).toBe(1);
    expect(plan.members[0]?.profile_id).toContain("backend");
    const concrete = composeTeam({
      objective:
        "The backend developer and the frontend developer must edit only lib.mjs so add returns a plus b and npm test passes. Do not edit test.mjs.",
      catalog,
    });
    const concreteIds = concrete.members.map((member) => member.profile_id);
    expect(concreteIds).toContain("engineering-backend-architect");
    expect(concreteIds).toContain("engineering-frontend-developer");
    expect(concreteIds).not.toContain("unity-editor-tool-developer");
    const selected = loadSpecialistL2(active.find((row) => row.id === plan.members[0]?.profile_id)!);
    expect(selected.body.length).toBeGreaterThan(selected.description.length);
    expect(profileGrantsTools()).toBe(false);
    let bodyTokens = 0;
    for (const row of active) {
      bodyTokens += Math.ceil(readFileSync(row.source_path, "utf-8").length / 4);
    }
    expect(plan.estimated_profile_tokens).toBeLessThan(bodyTokens / 20);
    expect(catalogFingerprint(catalog)).toMatch(/^[a-f0-9]{64}$/);
    const startup = composeTeam({
      objective: "startup",
      catalog,
      preset: books.find((book) => book.slug === "startup-mvp"),
      max_members: 3,
    });
    expect(startup.members).toHaveLength(3);
    expect(startup.rejected.some((row) => row.reason.includes("week 3+"))).toBe(true);
    const copy = scratch();
    const imported = importAgencySource(root, copy);
    const again = importAgencySource(root, copy);
    expect(imported.source_files).toBe(286);
    expect(again.copied).toBe(0);
    expect(again.unchanged).toBe(imported.source_files);
  });

  it("lists the vendored catalog through the CLI surface", async () => {
    let payload: { count?: number } = {};
    const result = await handleV64Surface(
      { group: "specialists", command: "list" },
      { printJson: (value) => { payload = value as { count?: number }; }, cwd: scratch() },
    );
    expect(result).toEqual({ handled: true, exitCode: 0 });
    expect(payload.count).toBe(283);
  });
});
