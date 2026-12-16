// Tests for the doc-authoring OpenCode glue: a fake plugin context collects the
// skills it registers.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import plugin from "./index.ts";

const SKILLS = fileURLToPath(new URL("../skills/", import.meta.url));

async function load(existing: { id: string }[] = []) {
  const skills: any[] = [...existing];
  const ctx = {
    skill: {
      transform: async (fn: (editor: any) => void) =>
        fn({ get: (id: string) => skills.find((s) => s.id === id), add: (s: unknown) => void skills.push(s) }),
    },
  } satisfies Parameters<typeof plugin.setup>[0];
  await plugin.setup(ctx);
  return skills;
}

test("has a stable plugin id", () => {
  assert.equal(plugin.id, "ai-extension-collection.doc-authoring");
});

test("registers agents-documentation from its SKILL.md, model-invocable", async () => {
  const skill = (await load()).find((s) => s.id === "agents-documentation");
  assert.ok(skill, "agents-documentation is missing");
  assert.equal(skill.name, "agents-documentation");
  assert.match(skill.description, /^Create and maintain internal project documentation/);
  assert.equal(skill.path, `${SKILLS}agents-documentation/SKILL.md`);
  assert.equal(skill.autoinvoke, undefined);
  assert.match(skill.content, /^\n?# Agents Documentation/);
});

test("keeps a skill the user already has under the same id", async () => {
  const mine = { id: "agents-documentation", name: "mine" };
  const skills = await load([mine]);
  assert.deepEqual(skills, [mine]);
});

test("ships the same skills.ts as coding-guides", () => {
  const read = (plugin: string) => readFileSync(new URL(`../../${plugin}/opencode/skills.ts`, import.meta.url), "utf8");
  assert.equal(read("doc-authoring"), read("coding-guides"));
});

test("package.json makes the plugin directory an OpenCode package at the Claude version", () => {
  const json = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
  const pkg = json("../package.json");
  assert.equal(pkg.type, "module");
  assert.equal(pkg.exports["."], "./opencode/index.ts");
  assert.equal(pkg.version, json("../.claude-plugin/plugin.json").version);
  assert.equal(pkg.dependencies, undefined);
});
