// Tests for the coding-guides pi glue: a fake pi collects the handlers, and
// the real shared script decides tool calls.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import codingGuides, { SECTION } from "./index.ts";

// Listed from disk, not from index.ts, so a guide missing from its list fails.
const CONTEXT = fileURLToPath(new URL("../context/", import.meta.url));

// Without jq the shared script can't parse the payload and blocks every commit
// with an install hint, so the rule-specific reasons below need jq.
const HAS_JQ = spawnSync("jq", ["--version"]).status === 0;

type Handler = (event: any, ctx?: any) => any;

function load() {
  const handlers = new Map<string, Handler>();
  codingGuides({ on: (name: string, handler: Handler) => handlers.set(name, handler) } as any);
  return handlers;
}

function toolCall(toolName: string, input: Record<string, unknown>) {
  return load().get("tool_call")!({ type: "tool_call", toolCallId: "t1", toolName, input });
}

test("registers the prompt, tool-call, and agent-end handlers", () => {
  const handlers = load();
  assert.ok(handlers.has("before_agent_start"));
  assert.ok(handlers.has("tool_call"));
  assert.ok(handlers.has("agent_end"));
});

test("adds every context file to the system-prompt section", () => {
  const event = { systemPromptOptions: { sections: { other: "keep" } as Record<string, string> } };
  load().get("before_agent_start")!(event);
  const section = event.systemPromptOptions.sections[SECTION];
  const files = readdirSync(CONTEXT).filter((name) => name.endsWith(".md"));
  assert.ok(files.length > 0);
  for (const name of files) {
    assert.ok(section.includes(readFileSync(join(CONTEXT, name), "utf8")), `${name} is missing from the section`);
  }
  assert.equal(event.systemPromptOptions.sections.other, "keep");
});

test("blocks a multi-paragraph commit with the script's reason", { skip: !HAS_JQ && "jq not installed" }, () => {
  const result = toolCall("bash", { command: 'git commit -m "feat: x" -m "the body"' });
  assert.equal(result?.block, true);
  assert.match(result.reason, /BLOCKED by coding-guides: multiple -m flags/);
  assert.match(result.reason, /git commit -m "<type>: one-line summary"/);
});

test("blocks a newline inside -m", { skip: !HAS_JQ && "jq not installed" }, () => {
  const result = toolCall("bash", { command: 'git commit -m "feat: x\n\n- bullet"' });
  assert.equal(result?.block, true);
  assert.match(result.reason, /spans multiple lines/);
});

test("allows a single-line commit", { skip: !HAS_JQ && "jq not installed" }, () => {
  assert.equal(toolCall("bash", { command: 'git add -A && git commit -m "fix: bug"' }), undefined);
});

test("allows commands other than git commit", () => {
  assert.equal(toolCall("bash", { command: "ls -la" }), undefined);
});

test("ignores tools other than bash", () => {
  assert.equal(toolCall("write", { path: "x", content: 'git commit -m "a" -m "b"' }), undefined);
});

const HAS_PYTHON = spawnSync("python3", ["--version"]).status === 0;

function reply(text: string) {
  return { type: "agent_end", messages: [{ role: "user", content: "q" }, { role: "assistant", content: [{ type: "text", text }] }] };
}

test("hands style findings from one reply to the next prompt only", { skip: !HAS_PYTHON && "python3 not installed" }, () => {
  const handlers = load();
  const notes: string[] = [];
  handlers.get("agent_end")!(reply("The commit is blocked by the hook."), { hasUI: true, ui: { notify: (m: string) => notes.push(m) } });
  assert.match(notes[0] ?? "", /Style check: 1 issue/);

  const next = { systemPromptOptions: { sections: {} as Record<string, string> } };
  handlers.get("before_agent_start")!(next);
  assert.match(next.systemPromptOptions.sections[SECTION], /passive voice "is blocked"/);

  const after = { systemPromptOptions: { sections: {} as Record<string, string> } };
  handlers.get("before_agent_start")!(after);
  assert.doesNotMatch(after.systemPromptOptions.sections[SECTION], /Problems found/);
});

test("a clean reply adds no style findings", { skip: !HAS_PYTHON && "python3 not installed" }, () => {
  const handlers = load();
  handlers.get("agent_end")!(reply("The hook blocks the commit."), { hasUI: false });
  const next = { systemPromptOptions: { sections: {} as Record<string, string> } };
  handlers.get("before_agent_start")!(next);
  assert.doesNotMatch(next.systemPromptOptions.sections[SECTION], /Problems found/);
});
