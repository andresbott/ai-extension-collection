// End-to-end tests for the pi glue: a fake pi and ctx, a fake model, and the
// real scripts against throwaway Git fixtures with the shared fake gh.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import factory from "./index.ts";

const FAKE_GH = join(dirname(dirname(fileURLToPath(import.meta.url))), "scripts", "testdata", "fake-gh");
const FAKE_SSH = join(dirname(FAKE_GH), "fake-ssh");
// The account tests need factory to pick the gh account itself.
for (const name of ["GH_TOKEN", "GITHUB_TOKEN", "GH_ENTERPRISE_TOKEN", "GITHUB_ENTERPRISE_TOKEN", "FAKE_SSH_LOGIN"]) {
  delete process.env[name];
}

// Every temp folder the tests make, removed once they have all run.
const tempRoots: string[] = [];
after(() => {
  for (const root of tempRoots) rmSync(root, { recursive: true, force: true });
});

function tempDir(prefix: string) {
  const root = mkdtempSync(join(tmpdir(), prefix));
  tempRoots.push(root);
  return root;
}

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
}

/** A repo on main with one commit; with a remote, a bare origin and the fake gh on PATH. */
function fixture(withRemote: boolean) {
  const root = tempDir("factory-pi-");
  const repo = join(root, "repo");
  mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.name", "Factory Test");
  git(repo, "config", "user.email", "factory@example.invalid");
  writeFileSync(join(repo, "README.md"), "base\n");
  git(repo, "add", "README.md");
  git(repo, "commit", "-qm", "init");
  const gh = join(root, "gh");
  if (withRemote) {
    const remote = join(root, "remote.git");
    execFileSync("git", ["init", "-q", "--bare", "-b", "main", remote]);
    git(repo, "remote", "add", "origin", remote);
    git(repo, "push", "-qu", "origin", "main");
    git(repo, "remote", "set-head", "origin", "main");
    const bin = join(root, "bin");
    mkdirSync(bin);
    mkdirSync(gh);
    copyFileSync(FAKE_GH, join(bin, "gh"));
    execFileSync("chmod", ["+x", join(bin, "gh")]);
    process.env.PATH = `${bin}:${process.env.PATH}`;
    process.env.FAKE_GH = gh;
  }
  return { repo, gh };
}

/** Load the extension into a fake pi; the fake model answers with `reply`. */
function load(cwd: string, reply: string, choice?: string, available: { provider: string; id: string }[] = []) {
  const commands = new Map<string, { handler: (args: string, ctx: unknown) => Promise<void> }>();
  const messages: string[] = [];
  const userMessages: string[] = [];
  const prompts: string[] = [];
  const models: string[] = [];
  const pi = {
    registerCommand: (name: string, options: { handler: (args: string, ctx: unknown) => Promise<void> }) =>
      commands.set(name, options),
    sendMessage: (m: { content: string }) => messages.push(m.content),
    sendUserMessage: (m: string) => userMessages.push(m),
  };
  const ctx = {
    cwd,
    hasUI: true,
    model: { provider: "fake", id: "model" },
    ui: { notify: () => {}, setWidget: () => {}, select: async () => choice },
    waitForIdle: async () => {},
    modelRegistry: {
      getAvailable: () => available,
      complete: async (
        model: { provider: string; id: string },
        context: { messages: { content: { text: string }[] }[] },
      ) => {
        models.push(`${model.provider}/${model.id}`);
        prompts.push(context.messages[0].content[0].text);
        return { stopReason: "stop", content: [{ type: "text", text: reply }] };
      },
    },
  };
  factory(pi as never);
  const run = (name: string, args = "") => commands.get(name)!.handler(args, ctx);
  return { commands, messages, userMessages, prompts, models, run };
}

test("registers the factory commands", () => {
  const { commands } = load(tmpdir(), "");
  assert.deepEqual([...commands.keys()], [
    "factory:auto-deliver",
    "factory:auto-improve",
    "factory:review-branch",
    "factory:review-pr",
    "factory:new-branch",
    "factory:open-pr",
    "factory:ship",
  ]);
});

test("a prompt command sends its command file with the plugin root and arguments filled in", async () => {
  const pi = load(tmpdir(), "");
  await pi.run("factory:auto-deliver", "-f other.json");
  assert.equal(pi.userMessages.length, 1);
  const root = dirname(dirname(fileURLToPath(import.meta.url)));
  assert.ok(pi.userMessages[0].includes(`${root}/references/delivery-engine.md`), "engine path resolved");
  assert.ok(!pi.userMessages[0].includes("CLAUDE_PLUGIN_ROOT"), "no unresolved plugin root");
  assert.ok(!pi.userMessages[0].startsWith("---"), "frontmatter stripped");
  assert.match(pi.userMessages[0], /\n\nARGUMENTS: -f other\.json$/);
});

test("the review commands resolve the review engine, and review-branch the delivery engine too", async () => {
  const pi = load(tmpdir(), "");
  const root = dirname(dirname(fileURLToPath(import.meta.url)));
  await pi.run("factory:review-pr", "12");
  await pi.run("factory:review-branch");
  assert.equal(pi.userMessages.length, 2);
  for (const message of pi.userMessages) {
    assert.ok(message.includes(`${root}/references/review-engine.md`), "review engine path resolved");
    assert.ok(!message.includes("CLAUDE_PLUGIN_ROOT"), "no unresolved plugin root");
  }
  assert.ok(pi.userMessages[1].includes(`${root}/references/delivery-engine.md`), "delivery engine path resolved");
});

test("/factory:new-branch names the branch with the model and creates it", async () => {
  const { repo } = fixture(false);
  writeFileSync(join(repo, "new.txt"), "x\n"); // a change to name the branch after
  const pi = load(repo, "=== branch\nfeat/pi-e2e\nfeat/other\nfeat/third");
  await pi.run("factory:new-branch");
  assert.equal(git(repo, "branch", "--show-current"), "feat/pi-e2e");
  assert.match(pi.prompts[0], /^NEED_NAME on=main/);
  assert.match(pi.messages[0], /DONE state=created branch=feat\/pi-e2e from=main/);
  assert.match(pi.messages[0], /^\*\*\/factory:new-branch\*\*\n\nsuccess: created feat\/pi-e2e from main and switched to it\n\n```text\n/);
  assert.deepEqual(pi.models, ["fake/model"], "no cheap model available: the session's model");
});

test("texts are written by a cheap available model, not the session's model", async () => {
  const { repo } = fixture(false);
  writeFileSync(join(repo, "new.txt"), "x\n"); // a change to name the branch after
  const available = [
    { provider: "fake", id: "model" },
    { provider: "fake", id: "claude-haiku-4.5" },
    { provider: "other", id: "claude-haiku-9" },
  ];
  const pi = load(repo, "=== branch\nfeat/cheap\nfeat/b\nfeat/c", undefined, available);
  await pi.run("factory:new-branch");
  assert.deepEqual(pi.models, ["fake/claude-haiku-4.5"]);
  assert.equal(git(repo, "branch", "--show-current"), "feat/cheap");
});

test("a complex change runs the expert on the session's model; simple texts stay cheap", async () => {
  const { repo } = fixture(true);
  writeFileSync(join(repo, "README.md"), "base\nchange\n");
  // A fake `pi` that records its arguments and saves no draft, so the cheap writer takes over.
  const bin = tempDir("factory-fake-pi-");
  const fakePi = join(bin, "pi");
  const argsFile = join(bin, "args");
  writeFileSync(fakePi, `#!/usr/bin/env bash\nprintf '%s\\n' "$@" > "${argsFile}"\n`);
  execFileSync("chmod", ["+x", fakePi]);
  const reply = ["=== branch", "feat/pi-expert", "=== title", "Add a change", "=== subject", "feat: add a change", "=== body", "## Summary", "Why."].join("\n");
  const available = [
    { provider: "fake", id: "model" },
    { provider: "fake", id: "claude-haiku-4.5" },
  ];
  const pi = load(repo, reply, undefined, available);
  process.env.FACTORY_PI_BIN = fakePi;
  process.env.FACTORY_CMD_COMPLEX_LINES = "0"; // rate every change complex
  try {
    await pi.run("factory:ship", "no tag");
  } finally {
    delete process.env.FACTORY_PI_BIN;
    delete process.env.FACTORY_CMD_COMPLEX_LINES;
  }
  const expertArgs = readFileSync(argsFile, "utf8").split("\n");
  assert.equal(expertArgs[expertArgs.indexOf("--model") + 1], "fake/model", "expert on the session's model");
  assert.deepEqual(pi.models, ["fake/claude-haiku-4.5"], "the fallback texts on the cheap model");
  assert.match(pi.messages[0], /SHIPPED pr=#7 /);
  assert.match(pi.messages[0], /The expert writer saved no draft/);
});

test("a fractional FACTORY_EXPERT_TIMEOUT still runs the expert and ships", async () => {
  const { repo } = fixture(true);
  writeFileSync(join(repo, "README.md"), "base\nchange\n");
  // A fake `pi` that records that it ran and saves no draft, so the cheap writer takes over.
  const bin = tempDir("factory-fake-pi-");
  const fakePi = join(bin, "pi");
  const ranFile = join(bin, "ran");
  writeFileSync(fakePi, `#!/usr/bin/env bash\ntouch "${ranFile}"\n`);
  execFileSync("chmod", ["+x", fakePi]);
  const reply = ["=== branch", "feat/pi-expert", "=== title", "Add a change", "=== subject", "feat: add a change", "=== body", "## Summary", "Why."].join("\n");
  const pi = load(repo, reply);
  process.env.FACTORY_PI_BIN = fakePi;
  process.env.FACTORY_CMD_COMPLEX_LINES = "0"; // rate every change complex
  process.env.FACTORY_EXPERT_TIMEOUT = "1.0005"; // 1000.5 ms: not a whole number
  try {
    await pi.run("factory:ship", "no tag");
  } finally {
    delete process.env.FACTORY_PI_BIN;
    delete process.env.FACTORY_CMD_COMPLEX_LINES;
    delete process.env.FACTORY_EXPERT_TIMEOUT;
  }
  assert.ok(existsSync(ranFile), "the expert ran");
  assert.match(pi.messages[0], /SHIPPED pr=#7 /);
  assert.match(pi.messages[0], /The expert writer saved no draft/);
});

test("an expert that outlives FACTORY_EXPERT_TIMEOUT is killed and the cheap writer takes over", { timeout: 20_000 }, async () => {
  const { repo } = fixture(true);
  writeFileSync(join(repo, "README.md"), "base\nchange\n");
  // A fake `pi` that would take 30 s and saves no draft; exec lets the kill stop the sleep.
  const bin = tempDir("factory-fake-pi-");
  const fakePi = join(bin, "pi");
  const startedFile = join(bin, "started");
  writeFileSync(fakePi, `#!/usr/bin/env bash\ntouch "${startedFile}"\nexec sleep 30\n`);
  execFileSync("chmod", ["+x", fakePi]);
  const reply = ["=== branch", "feat/pi-expert", "=== title", "Add a change", "=== subject", "feat: add a change", "=== body", "## Summary", "Why."].join("\n");
  const pi = load(repo, reply);
  process.env.FACTORY_PI_BIN = fakePi;
  process.env.FACTORY_CMD_COMPLEX_LINES = "0"; // rate every change complex
  process.env.FACTORY_EXPERT_TIMEOUT = "0.5";
  const start = Date.now();
  try {
    await pi.run("factory:ship", "no tag");
  } finally {
    delete process.env.FACTORY_PI_BIN;
    delete process.env.FACTORY_CMD_COMPLEX_LINES;
    delete process.env.FACTORY_EXPERT_TIMEOUT;
  }
  const elapsed = Date.now() - start;
  assert.ok(existsSync(startedFile), "the expert started");
  assert.ok(elapsed < 15_000, `the ship took ${elapsed} ms`);
  assert.match(pi.messages[0], /SHIPPED pr=#7 /);
  assert.match(pi.messages[0], /The expert writer saved no draft/);
});

test("FACTORY_CHEAP_MODEL overrides the cheap pick", async () => {
  const { repo } = fixture(false);
  writeFileSync(join(repo, "new.txt"), "x\n"); // a change to name the branch after
  const available = [
    { provider: "fake", id: "claude-haiku-4.5" },
    { provider: "fake", id: "big" },
  ];
  const pi = load(repo, "=== branch\nfeat/override\nfeat/b\nfeat/c", undefined, available);
  process.env.FACTORY_CHEAP_MODEL = "fake/big";
  try {
    await pi.run("factory:new-branch");
  } finally {
    delete process.env.FACTORY_CHEAP_MODEL;
  }
  assert.deepEqual(pi.models, ["fake/big"]);
});

test("/factory:ship ships a small change end to end with the cheap writer", async () => {
  const { repo, gh } = fixture(true);
  writeFileSync(join(repo, "README.md"), "base\nchange\n");
  const reply = [
    "=== branch",
    "feat/pi-ship",
    "=== title",
    "Add a change",
    "=== subject",
    "feat(readme): add a change",
    "=== body",
    "## Summary",
    "Because it's needed.",
  ].join("\n");
  const pi = load(repo, reply);
  await pi.run("factory:ship", "no tag");
  assert.match(pi.messages[0], /SHIPPED pr=#7 .* tag=declined /);
  assert.match(pi.messages[0], /^\*\*\/factory:ship\*\*\n\nsuccess: ship finished: PR #7 merged, main synced, branch cleaned up\n\n```text\n/);
  assert.equal(git(repo, "branch", "--show-current"), "main");
  assert.equal(git(repo, "log", "-1", "--format=%s", "feat/pi-ship"), "feat(readme): add a change");
  assert.equal(readFileSync(join(gh, "title"), "utf8"), "Add a change");
  assert.match(readFileSync(join(gh, "body"), "utf8"), /Because it's needed\./);
  assert.match(readFileSync(join(gh, "merge"), "utf8"), /--subject feat\(readme\): add a change \(#7\)/);
});

test("a model reply without a requested text stops before any mutation", async () => {
  const { repo } = fixture(true);
  writeFileSync(join(repo, "README.md"), "base\nchange\n");
  const pi = load(repo, "=== branch\nfeat/half");
  await pi.run("factory:ship");
  assert.match(pi.messages[0], /\n\nerror: the model did not write a title$/);
  assert.equal(git(repo, "branch", "--show-current"), "main");
});

test("/factory:open-pr asks which gh account to use and opens the PR with it", async () => {
  const { repo, gh } = fixture(true);
  // GitHub's URL for the account check; pushes still go to the local bare remote.
  const remote = git(repo, "remote", "get-url", "origin");
  git(repo, "remote", "set-url", "origin", "git@github.com:o/r.git");
  git(repo, "remote", "set-url", "--push", "origin", remote);
  const bin = dirname(execFileSync("bash", ["-c", "command -v gh"], { encoding: "utf8" }).trim());
  copyFileSync(FAKE_SSH, join(bin, "ssh"));
  execFileSync("chmod", ["+x", join(bin, "ssh")]);
  writeFileSync(join(gh, "logins"), "a b");
  writeFileSync(join(gh, "push"), "a b");
  git(repo, "switch", "-qc", "feat/pi-account");
  writeFileSync(join(repo, "README.md"), "base\naccount\n");
  const reply = ["=== title", "Pick an account", "=== subject", "feat: pick an account", "=== body", "## Summary", "Why."].join("\n");
  const pi = load(repo, reply, "b");
  await pi.run("factory:open-pr");
  assert.match(pi.messages[0], /READY pr=#7 /);
  const config = JSON.parse(readFileSync(join(repo, ".git", "factory.json"), "utf8"));
  assert.equal(config.account, "b");
  assert.equal(config.source, "asked");
  assert.match(readFileSync(join(gh, "tokens"), "utf8"), /^tok-b\tpr create /m);
});
