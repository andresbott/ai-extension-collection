// Tests for the regex graders of the writing evals: each grader's pattern,
// flags, and match mode are applied to sample last messages, the way the
// eval runner applies them (JavaScript RegExp).
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const EVALS = fileURLToPath(new URL(".", import.meta.url));

type RegexGrader = { pattern: string; flags: string; match: string };

// Reads the frontmatter of a regex grader. Values are plain or single-quoted
// YAML scalars, the only forms the graders use.
function readGrader(file: string): RegexGrader {
  const text = readFileSync(file, "utf8");
  const front = /^---\n([\s\S]*?)\n---\n/.exec(text);
  assert.ok(front, `${file}: missing frontmatter`);
  const fields: Record<string, string> = {};
  for (const line of front[1].split("\n")) {
    const kv = /^(\w+):\s*(.*)$/.exec(line);
    if (!kv) continue;
    const raw = kv[2].trim();
    fields[kv[1]] = raw.startsWith("'") && raw.endsWith("'") ? raw.slice(1, -1).replaceAll("''", "'") : raw;
  }
  assert.equal(fields.type, "regex", `${file}: not a regex grader`);
  return { pattern: fields.pattern, flags: fields.flags ?? "", match: fields.match };
}

function passes(grader: RegexGrader, message: string): boolean {
  const found = new RegExp(grader.pattern, grader.flags).test(message);
  if (grader.match === "contains") return found;
  if (grader.match === "not_contains") return !found;
  throw new Error(`unknown match mode: ${grader.match}`);
}

// Every copy of a shared grader, one per eval case that has it.
function gradersNamed(name: string): [string, RegexGrader][] {
  const files = readdirSync(EVALS)
    .filter((entry) => statSync(join(EVALS, entry)).isDirectory())
    .map((entry) => join(EVALS, entry, "graders", name))
    .filter((file) => existsSync(file));
  assert.ok(files.length > 0, `no ${name} graders found`);
  return files.map((file) => [file, readGrader(file)]);
}

function check(name: string, accept: string[], reject: string[]) {
  for (const [file, grader] of gradersNamed(name)) {
    for (const message of accept) assert.ok(passes(grader, message), `${file} should pass:\n${message}`);
    for (const message of reject) assert.ok(!passes(grader, message), `${file} should fail:\n${message}`);
  }
}

test("01-code-block passes only a message that is one fenced block", () => {
  check(
    "01-code-block.md",
    [
      "```\nThursday afternoon works.\n```",
      "```text\nThursday afternoon works.\nOnly staging.\n```",
      "\n```\nThursday afternoon works.\n```\n",
      "````\nUse ``` to fence code.\n````",
    ],
    [
      "Here is the rewrite:\n\n```\nThursday afternoon works.\n```\n\nWant a shorter version?",
      "Here is the rewrite:\n\n```\nThursday afternoon works.\n```",
      "```\nThursday afternoon works.\n```\n\nWant a shorter version?",
      "```\na\n```\n\nOr shorter:\n```\nb\n```",
      "````\na\n````\n\nOr shorter:\n````\nb\n````",
      "Thursday afternoon works.",
    ],
  );
});

test("03-no-filler fails on filler words in any form and on a Certainly opening", () => {
  check(
    "03-no-filler.md",
    [
      "I am certainly not sure the rule is the cause.",
      "```\nThursday afternoon works. Only staging needs extra attention.\n```",
    ],
    [
      "Certainly! We leveraged the cache",
      "```\nCertainly, here it is.\n```",
      "We leverage the cache.",
      "The rollout went seamlessly.",
      "We streamlined the deploy.",
      "We are delving into the logs.",
      "The fix is robust.",
      "Crucially, staging is affected.",
      "With that said, the fix is ready.",
      "Furthermore, staging is affected.",
      "It is worth noting that staging is affected.",
    ],
  );
});

test("human-reply-ask shares the text graders and has no code-block grader", () => {
  const dir = join(EVALS, "human-reply-ask");
  const prompt = readFileSync(join(dir, "prompt.md"), "utf8");
  assert.match(prompt, /^tags: \[human\]$/m);
  assert.match(prompt, /^\/writing:human reply to this /m);
  assert.deepEqual(readdirSync(join(dir, "graders")).sort(), [
    "02-no-em-dash.md",
    "03-no-filler.md",
    "04-expected-output.md",
  ]);
  for (const shared of ["02-no-em-dash.md", "03-no-filler.md"]) {
    assert.equal(
      readFileSync(join(dir, "graders", shared), "utf8"),
      readFileSync(join(EVALS, "human-reply", "graders", shared), "utf8"),
      `${shared} differs from the shared copy`,
    );
  }
  assert.match(readFileSync(join(dir, "graders", "04-expected-output.md"), "utf8"), /^type: llm$/m);
});
