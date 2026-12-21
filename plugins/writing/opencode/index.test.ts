// Tests for the writing OpenCode glue: a fake plugin context collects the
// skills and commands it registers.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import plugin from "./index.ts";

const SKILLS = fileURLToPath(new URL("../skills/", import.meta.url));

async function load(existing: { id: string }[] = []) {
  const skills: any[] = [...existing];
  const commands: any[] = [];
  const prompts: any[] = [];
  const ctx = {
    session: { prompt: async (input: unknown) => void prompts.push(input) },
    skill: {
      transform: async (fn: (editor: any) => void) =>
        fn({ get: (id: string) => skills.find((s) => s.id === id), add: (s: unknown) => void skills.push(s) }),
    },
    command: {
      transform: async (fn: (editor: any) => void) => fn({ add: (c: unknown) => void commands.push(c) }),
    },
  } satisfies Parameters<typeof plugin.setup>[0];
  await plugin.setup(ctx);
  return { skills, commands, prompts };
}

test("has a stable plugin id", () => {
  assert.equal(plugin.id, "ai-extension-collection.writing");
});

test("registers tldr, human, and explain from their SKILL.md files", async () => {
  const { skills } = await load();
  assert.deepEqual(skills.map((s) => s.id).sort(), ["explain", "human", "tldr"]);
  const tldr = skills.find((s) => s.id === "tldr");
  assert.equal(tldr.name, "tldr");
  assert.match(tldr.description, /^Use when you want a short executive summary/);
  assert.equal(tldr.path, `${SKILLS}tldr/SKILL.md`);
  assert.ok(readFileSync(tldr.path, "utf8").endsWith(tldr.content));
  assert.doesNotMatch(tldr.content, /^---/);
  const human = skills.find((s) => s.id === "human");
  assert.equal(human.name, "human");
  assert.match(human.description, /sounds like Andrés/);
  const explain = skills.find((s) => s.id === "explain");
  assert.match(explain.description, /^Use when you want to know how a piece of code works/);
});

test("keeps the skills user-invoked, as disable-model-invocation says", async () => {
  const { skills } = await load();
  for (const skill of skills) assert.equal(skill.autoinvoke, false, `${skill.id} would auto-invoke`);
});

test("keeps a skill the user already has under the same id", async () => {
  const mine = { id: "tldr", name: "mine" };
  const { skills } = await load([mine]);
  assert.equal(skills.filter((s) => s.id === "tldr").length, 1);
  assert.equal(skills.find((s) => s.id === "tldr"), mine);
});

test("adds /tldr, /human, and /explain commands that prompt the session with the skill", async () => {
  const { commands, prompts } = await load();
  assert.deepEqual(commands.map((c) => c.name).sort(), ["explain", "human", "tldr"]);
  const human = commands.find((c) => c.name === "human");
  await human.execute({ sessionID: "s1", prompt: { text: "for slack: the deploy is done" }, delivery: "queue" });
  assert.deepEqual(prompts, [
    { text: "for slack: the deploy is done", skills: [{ id: "human" }], sessionID: "s1", delivery: "queue" },
  ]);
});

test("a bare command still sends a prompt that names the skill", async () => {
  const { commands, prompts } = await load();
  await commands.find((c) => c.name === "tldr").execute({ sessionID: "s1", prompt: { text: "" }, delivery: "queue" });
  assert.match(prompts[0].text, /tldr/);
});

test("ships the same skills.ts as doc-authoring", () => {
  const read = (plugin: string) => readFileSync(new URL(`../../${plugin}/opencode/skills.ts`, import.meta.url), "utf8");
  assert.equal(read("writing"), read("doc-authoring"));
});

test("package.json makes the plugin directory an OpenCode package at the Claude version", () => {
  const json = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
  const pkg = json("../package.json");
  assert.equal(pkg.type, "module");
  assert.equal(pkg.exports["."], "./opencode/index.ts");
  assert.equal(pkg.version, json("../.claude-plugin/plugin.json").version);
  assert.equal(pkg.dependencies, undefined);
});
