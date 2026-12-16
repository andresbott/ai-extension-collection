// Tests for the go-idioms OpenCode glue: a fake plugin context collects the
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
  assert.equal(plugin.id, "ai-extension-collection.go-idioms");
});

test("registers both Go skills from their SKILL.md files, model-invocable", async () => {
  const skills = await load();
  assert.deepEqual(skills.map((s) => s.id).sort(), ["effective-go", "golang-patterns"]);
  for (const skill of skills) {
    assert.equal(skill.path, `${SKILLS}${skill.id}/SKILL.md`);
    assert.ok(skill.description.length > 0, `${skill.id} has no description`);
    assert.equal(skill.autoinvoke, undefined);
    assert.ok(readFileSync(skill.path, "utf8").endsWith(skill.content));
  }
});

test("keeps a skill the user already has under the same id", async () => {
  const mine = { id: "effective-go", name: "mine" };
  const skills = await load([mine]);
  assert.equal(skills.find((s) => s.id === "effective-go"), mine);
  assert.equal(skills.length, 2);
});

test("ships the same skills.ts as coding-guides", () => {
  const read = (plugin: string) => readFileSync(new URL(`../../${plugin}/opencode/skills.ts`, import.meta.url), "utf8");
  assert.equal(read("go-idioms"), read("coding-guides"));
});

test("package.json makes the plugin directory an OpenCode package at the Claude version", () => {
  const json = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
  const pkg = json("../package.json");
  assert.equal(pkg.type, "module");
  assert.equal(pkg.exports["."], "./opencode/index.ts");
  assert.equal(pkg.version, json("../.claude-plugin/plugin.json").version);
  assert.equal(pkg.dependencies, undefined);
});
