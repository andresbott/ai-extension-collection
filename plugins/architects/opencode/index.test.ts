// Tests for the architects OpenCode glue: a fake agent editor collects the
// agents built from the Claude Code agent files.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

import plugin from "./index.ts";

const AGENTS = new URL("../agents/", import.meta.url);

type Agent = { id: string; name: string; mode: string; hidden: boolean; permissions: { action: string; resource: string; effect: string }[]; [key: string]: unknown };

/** A fake OpenCode agent editor; update() creates a missing agent from defaults, as OpenCode does. */
async function load(existing: Agent[] = []) {
  const agents = new Map(existing.map((a) => [a.id, a]));
  const editor = {
    get: (id: string) => agents.get(id),
    update: (id: string, fn: (agent: Agent) => void) => {
      const agent = agents.get(id) ?? { id, name: id, mode: "primary", hidden: false, permissions: [{ action: "*", resource: "*", effect: "allow" }] };
      fn(agent);
      agents.set(id, agent);
    },
  };
  const ctx = { agent: { transform: async (fn: (e: typeof editor) => void) => fn(editor) } } satisfies Parameters<typeof plugin.setup>[0];
  await plugin.setup(ctx);
  return agents;
}

const DENY_EDIT = { action: "edit", resource: "*", effect: "deny" };

test("has a stable plugin id", () => {
  assert.equal(plugin.id, "ai-extension-collection.architects");
});

test("registers one subagent per Claude agent file, with its prompt and description", async () => {
  const agents = await load();
  const files = readdirSync(AGENTS).filter((name) => name.endsWith(".md"));
  assert.equal(agents.size, files.length);
  const pike = agents.get("pike")!;
  assert.equal(pike.name, "Pike");
  assert.equal(pike.mode, "subagent");
  assert.equal(pike.hidden, false);
  assert.match(String(pike.description), /^Senior Go architect/);
  assert.match(String(pike.system), /^# Pike — Senior Go Architect/);
  assert.ok(readFileSync(new URL("pike-go.md", AGENTS), "utf8").includes(String(pike.system)));
});

test("sets no model, so the agents run on the user's model", async () => {
  for (const agent of (await load()).values()) assert.equal(agent.model, undefined, `${agent.id} sets a model`);
});

test("denies edits to agents whose Claude tool list has no edit tool", async () => {
  const agents = await load();
  for (const id of ["evans", "margaret"]) assert.deepEqual(agents.get(id)!.permissions.at(-1), DENY_EDIT, `${id} can edit`);
  assert.ok(!agents.get("pike")!.permissions.some((rule) => JSON.stringify(rule) === JSON.stringify(DENY_EDIT)));
});

test("keeps an agent the user already has under the same id", async () => {
  const mine: Agent = { id: "pike", name: "My Pike", mode: "primary", hidden: false, permissions: [] };
  const agents = await load([mine]);
  assert.equal(agents.get("pike"), mine);
  assert.equal(mine.name, "My Pike");
});

test("ships the same agents.ts as factory", () => {
  const read = (name: string) => readFileSync(new URL(`../../${name}/opencode/agents.ts`, import.meta.url), "utf8");
  assert.equal(read("architects"), read("factory"));
});

test("package.json makes the plugin directory an OpenCode package at the Claude version", () => {
  const json = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
  const pkg = json("../package.json");
  assert.equal(pkg.type, "module");
  assert.equal(pkg.exports["."], "./opencode/index.ts");
  assert.equal(pkg.version, json("../.claude-plugin/plugin.json").version);
  assert.equal(pkg.dependencies, undefined);
});
