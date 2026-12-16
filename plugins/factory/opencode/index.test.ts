// Tests for the factory OpenCode glue: a fake OpenCode context, the real
// scripts in a throwaway repository, and the fake gh from the script tests.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { loadAgents } from "./agents.ts";
import plugin from "./index.ts";
import { loadSkills } from "./skills.ts";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const FAKE_GH = join(ROOT, "scripts", "testdata", "fake-gh");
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
  const root = tempDir("factory-opencode-");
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

type Model = { providerID: string; id: string };
type Session = { id: string; model?: Model; location: { directory: string }; subpath?: string };
type Ctx = Parameters<typeof plugin.setup>[0];

/**
 * Load the plugin into a fake OpenCode context for a session in `cwd`. The
 * fake model answers every one-shot call with `reply`; the question form
 * answers with `choice`.
 */
async function load(cwd: string, reply = "", choice?: string, available: Model[] = [], subpath?: string) {
  const commands = new Map<string, { description?: string; execute(input: unknown): Promise<void> }>();
  const skills: any[] = [];
  const agents = new Map<string, any>();
  const prompts: any[] = [];
  const reports: any[] = [];
  const generated: string[] = [];
  const models: string[] = [];
  const children: any[] = [];
  const forms: any[] = [];
  const removed: string[] = [];
  const ctx = {
    session: {
      get: async ({ sessionID }: { sessionID: string }): Promise<Session> => ({
        id: sessionID,
        model: { providerID: "fake", id: "model" },
        location: { directory: cwd },
        ...(subpath ? { subpath } : {}),
      }),
      prompt: async (input: any) => void prompts.push(input),
      synthetic: async (input: any) => void reports.push(input),
      create: async (input: any) => {
        children.push(input);
        return { id: `child-${children.length}` };
      },
      wait: async () => {},
      interrupt: async () => {},
      remove: async ({ sessionID }: { sessionID: string }) => void removed.push(sessionID),
      form: {
        create: async (input: any) => {
          forms.push(input);
          return { id: `frm_${forms.length}` };
        },
        get: async () =>
          choice === undefined
            ? { state: { status: "cancelled" } }
            : { state: { status: "answered", answer: { choice } } },
      },
    },
    experimental: {
      generate: {
        text: async ({ prompt, model }: { prompt: string; model?: Model }) => {
          generated.push(prompt);
          models.push(model ? `${model.providerID}/${model.id}` : "default");
          return { text: reply };
        },
      },
    },
    model: { list: async () => ({ data: available }) },
    command: { transform: async (fn: (e: any) => void) => fn({ add: (c: any) => void commands.set(c.name, c) }) },
    skill: {
      transform: async (fn: (e: any) => void) =>
        fn({ get: (id: string) => skills.find((s) => s.id === id), add: (s: unknown) => void skills.push(s) }),
    },
    agent: {
      transform: async (fn: (e: any) => void) =>
        fn({
          get: (id: string) => agents.get(id),
          update: (id: string, update: (agent: any) => void) => {
            const agent = agents.get(id) ?? { id, name: id, mode: "primary", hidden: false, permissions: [] };
            update(agent);
            agents.set(id, agent);
          },
        }),
    },
  } satisfies Ctx;
  await plugin.setup(ctx);
  const run = (name: string, text = "") =>
    commands.get(name)!.execute({ sessionID: "s1", prompt: { text }, delivery: "queue" });
  return { ctx, commands, skills, agents, prompts, reports, generated, models, children, forms, removed, run };
}

/**
 * Ship a change that is rated complex, so pr-writer runs. `breakCtx` may
 * replace calls on the fake context before the run.
 */
async function shipComplex(breakCtx: (ctx: Ctx, repo: string) => void = () => {}) {
  const { repo, gh } = fixture(true);
  writeFileSync(join(repo, "README.md"), "base\nchange\n");
  const reply = ["=== branch", "feat/oc-expert", "=== title", "Add a change", "=== subject", "feat: add a change", "=== body", "## Summary", "Why."].join("\n");
  const available = [
    { providerID: "fake", id: "model" },
    { providerID: "fake", id: "claude-haiku-4.5" },
  ];
  const oc = await load(repo, reply, undefined, available);
  breakCtx(oc.ctx, repo);
  process.env.FACTORY_CMD_COMPLEX_LINES = "0"; // rate every change complex
  try {
    await oc.run("factory:ship", "no tag");
  } finally {
    delete process.env.FACTORY_CMD_COMPLEX_LINES;
  }
  return { oc, repo, gh };
}

test("has a stable plugin id", () => {
  assert.equal(plugin.id, "ai-extension-collection.factory");
});

test("registers the factory commands", async () => {
  const { commands } = await load(tmpdir());
  assert.deepEqual([...commands.keys()], [
    "factory:auto-deliver",
    "factory:auto-improve",
    "factory:review-branch",
    "factory:review-pr",
    "factory:new-branch",
    "factory:open-pr",
    "factory:ship",
  ]);
  assert.match(commands.get("factory:auto-deliver")!.description ?? "", /^Use when handing the rest of the current feature/);
});

test("registers the generate-readme skill and a hidden, read-only pr-writer agent", async () => {
  const { skills, agents } = await load(tmpdir());
  assert.deepEqual(skills.map((s) => s.id), ["generate-readme"]);
  const writer = agents.get("pr-writer");
  assert.equal(writer.mode, "subagent");
  assert.equal(writer.hidden, true);
  assert.match(writer.system, /^You write the pull request for the current branch/);
  assert.deepEqual(writer.permissions, [{ action: "edit", resource: "*", effect: "deny" }]);
});

test("a prompt command sends its command file with the plugin root and arguments filled in", async () => {
  const oc = await load(tmpdir());
  await oc.run("factory:auto-deliver", "-f other.json");
  assert.equal(oc.prompts.length, 1);
  const { text, sessionID, delivery } = oc.prompts[0];
  assert.equal(sessionID, "s1");
  assert.equal(delivery, "queue");
  assert.ok(text.includes(`${ROOT}/references/delivery-engine.md`), "engine path resolved");
  assert.ok(!text.includes("CLAUDE_PLUGIN_ROOT"), "no unresolved plugin root");
  assert.ok(!text.startsWith("---"), "frontmatter stripped");
  assert.match(text, /\n\nARGUMENTS: -f other\.json$/);
});

test("/factory:new-branch names the branch with the model and creates it", async () => {
  const { repo } = fixture(false);
  writeFileSync(join(repo, "new.txt"), "x\n"); // a change to name the branch after
  const oc = await load(repo, "=== branch\nfeat/oc-e2e\nfeat/other\nfeat/third");
  await oc.run("factory:new-branch");
  assert.equal(git(repo, "branch", "--show-current"), "feat/oc-e2e");
  assert.match(oc.generated[0], /NEED_NAME on=main/);
  assert.deepEqual(oc.models, ["fake/model"], "no cheap model available: the session's model");
  assert.equal(oc.reports.length, 1);
  const report = oc.reports[0];
  assert.equal(report.sessionID, "s1");
  assert.equal(report.resume, false, "the report must not start a model turn");
  assert.equal(report.description, "/factory:new-branch");
  assert.match(report.text, /^\*\*\/factory:new-branch\*\*\n\nsuccess: created feat\/oc-e2e from main and switched to it\n\n```text\n/);
});

test("texts are written by a cheap available model, not the session's model", async () => {
  const { repo } = fixture(false);
  writeFileSync(join(repo, "new.txt"), "x\n"); // a change to name the branch after
  const available = [
    { providerID: "fake", id: "model" },
    { providerID: "fake", id: "claude-haiku-4.5" },
    { providerID: "other", id: "claude-haiku-9" },
  ];
  const oc = await load(repo, "=== branch\nfeat/cheap\nfeat/b\nfeat/c", undefined, available);
  await oc.run("factory:new-branch");
  assert.deepEqual(oc.models, ["fake/claude-haiku-4.5"]);
  assert.equal(git(repo, "branch", "--show-current"), "feat/cheap");
});

test("FACTORY_CHEAP_MODEL overrides the cheap pick", async () => {
  const { repo } = fixture(false);
  writeFileSync(join(repo, "new.txt"), "x\n"); // a change to name the branch after
  const available = [
    { providerID: "fake", id: "claude-haiku-4.5" },
    { providerID: "fake", id: "big" },
  ];
  const oc = await load(repo, "=== branch\nfeat/override\nfeat/b\nfeat/c", undefined, available);
  process.env.FACTORY_CHEAP_MODEL = "fake/big";
  try {
    await oc.run("factory:new-branch");
  } finally {
    delete process.env.FACTORY_CHEAP_MODEL;
  }
  assert.deepEqual(oc.models, ["fake/big"]);
});

test("with no cheap model and no session model, texts are generated without a model", async () => {
  const { repo } = fixture(false);
  writeFileSync(join(repo, "new.txt"), "x\n"); // a change to name the branch after
  const oc = await load(repo, "=== branch\nfeat/no-model\nfeat/b\nfeat/c");
  oc.ctx.session.get = async ({ sessionID }: { sessionID: string }) => ({ id: sessionID, location: { directory: repo } });
  await oc.run("factory:new-branch");
  assert.deepEqual(oc.models, ["default"]);
  assert.equal(git(repo, "branch", "--show-current"), "feat/no-model");
});

test("a complex change runs pr-writer in its own session on the session's model", async () => {
  const { oc, repo } = await shipComplex();
  assert.equal(oc.children.length, 1);
  const child = oc.children[0];
  // No parent: a child's last reply would start a model turn in the user's session.
  assert.equal(child.parentID, undefined);
  assert.deepEqual(child.location, { directory: repo });
  assert.equal(child.agent, "pr-writer");
  assert.deepEqual(child.model, { providerID: "fake", id: "model" });
  const brief = oc.prompts.find((p) => p.sessionID === "child-1");
  assert.match(brief.text, new RegExp(`Draft command: ${ROOT}/scripts/ship\\.sh draft`));
  assert.deepEqual([...new Set(oc.models)], ["fake/claude-haiku-4.5"], "the fallback texts on the cheap model");
  assert.match(oc.reports[0].text, /SHIPPED pr=#7 /);
  assert.match(oc.reports[0].text, /The expert writer saved no draft/);
  assert.deepEqual(oc.removed, ["child-1"], "the writer's session is removed afterwards");
});

test("a draft saved by pr-writer becomes the PR text, not the cheap writer's", async () => {
  const { oc, gh } = await shipComplex((ctx, repo) => {
    // As pr-writer does: save the draft with the command from its brief.
    ctx.session.wait = async () => {
      const draft = ["draft", "--title", "Expert title", "--subject", "feat: expert subject", "--body-stdin"];
      execFileSync("bash", [join(ROOT, "scripts", "ship.sh"), ...draft], { cwd: repo, input: "## Summary\nFrom the expert.", stdio: ["pipe", "ignore", "ignore"] });
    };
  });
  assert.match(oc.reports[0].text, /SHIPPED pr=#7 /);
  assert.doesNotMatch(oc.reports[0].text, /saved no draft/);
  assert.equal(readFileSync(join(gh, "title"), "utf8"), "Expert title");
  assert.match(readFileSync(join(gh, "merge"), "utf8"), /--subject feat: expert subject \(#7\)/);
  assert.deepEqual(oc.removed, ["child-1"], "the writer's session is removed afterwards");
});

test("a pr-writer session whose wait fails leaves the PR texts to the cheap writer and removes the session", async () => {
  const { oc, gh } = await shipComplex((ctx) => {
    ctx.session.wait = async () => {
      throw new Error("session lost");
    };
  });
  assert.equal(oc.children.length, 1);
  assert.match(oc.reports[0].text, /SHIPPED pr=#7 /);
  assert.match(oc.reports[0].text, /The expert writer saved no draft/);
  assert.equal(readFileSync(join(gh, "title"), "utf8"), "Add a change");
  assert.deepEqual([...new Set(oc.models)], ["fake/claude-haiku-4.5"], "the fallback texts on the cheap model");
  assert.deepEqual(oc.removed, ["child-1"], "the writer's session is removed afterwards");
});

// If FACTORY_EXPERT_TIMEOUT is ignored, the time limit fails this test; the unref'd timer lets node exit.
test("a pr-writer that outlives FACTORY_EXPERT_TIMEOUT is interrupted and the cheap writer takes over", { timeout: 60_000 }, async () => {
  const interrupted: string[] = [];
  process.env.FACTORY_EXPERT_TIMEOUT = "0.05";
  let shipped;
  try {
    shipped = await shipComplex((ctx) => {
      ctx.session.wait = () => new Promise(() => {}); // never finishes on its own
      ctx.session.interrupt = async ({ sessionID }: { sessionID: string }) => void interrupted.push(sessionID);
    });
  } finally {
    delete process.env.FACTORY_EXPERT_TIMEOUT;
  }
  const { oc, gh } = shipped;
  assert.deepEqual(interrupted, ["child-1"]);
  assert.match(oc.reports[0].text, /SHIPPED pr=#7 /);
  assert.match(oc.reports[0].text, /The expert writer saved no draft/);
  assert.equal(readFileSync(join(gh, "title"), "utf8"), "Add a change");
  assert.deepEqual(oc.removed, ["child-1"], "the writer's session is removed afterwards");
});

test("a pr-writer session that cannot be created leaves the PR texts to the cheap writer", async () => {
  const { oc } = await shipComplex((ctx) => {
    ctx.session.create = async () => {
      throw new Error("bad agent");
    };
  });
  assert.match(oc.reports[0].text, /SHIPPED pr=#7 /);
  assert.match(oc.reports[0].text, /The expert writer saved no draft/);
  assert.deepEqual([...new Set(oc.models)], ["fake/claude-haiku-4.5"], "the fallback texts on the cheap model");
  assert.deepEqual(oc.removed, [], "no session to remove");
});

test("an unknown FACTORY_EXPERT_MODEL stops the ship with an error that names it and starts no pr-writer", async () => {
  process.env.FACTORY_EXPERT_MODEL = "typo/model";
  let shipped;
  try {
    shipped = await shipComplex();
  } finally {
    delete process.env.FACTORY_EXPERT_MODEL;
  }
  const { oc } = shipped;
  assert.match(oc.reports[0].text, /error: FACTORY_EXPERT_MODEL=typo\/model is not an available model/);
  assert.doesNotMatch(oc.reports[0].text, /SHIPPED/);
  assert.equal(oc.children.length, 0, "no pr-writer session");
  assert.deepEqual(oc.removed, [], "no session to remove");
});

test("a model list that fails for FACTORY_EXPERT_MODEL leaves the PR texts to the cheap writer and starts no pr-writer", async () => {
  process.env.FACTORY_EXPERT_MODEL = "fake/model";
  let shipped;
  try {
    shipped = await shipComplex((ctx) => {
      const list = ctx.model.list;
      let calls = 0;
      // Only the expert's lookup fails; the cheap writer lists the models again.
      ctx.model.list = async () => {
        if (++calls === 1) throw new Error("provider error");
        return list();
      };
    });
  } finally {
    delete process.env.FACTORY_EXPERT_MODEL;
  }
  const { oc } = shipped;
  assert.equal(oc.children.length, 0, "no pr-writer session");
  assert.match(oc.reports[0].text, /SHIPPED pr=#7 /);
  assert.match(oc.reports[0].text, /The expert writer saved no draft/);
  assert.deepEqual([...new Set(oc.models)], ["fake/claude-haiku-4.5"], "the fallback texts on the cheap model");
  assert.deepEqual(oc.removed, [], "no session to remove");
});

test("a pr-writer brief that fails leaves the PR texts to the cheap writer and removes the session", async () => {
  const { oc } = await shipComplex((ctx) => {
    const prompt = ctx.session.prompt;
    ctx.session.prompt = async (input) => {
      if (input.sessionID.startsWith("child-")) throw new Error("provider error");
      return prompt(input);
    };
  });
  assert.equal(oc.children.length, 1);
  assert.match(oc.reports[0].text, /SHIPPED pr=#7 /);
  assert.match(oc.reports[0].text, /The expert writer saved no draft/);
  assert.deepEqual([...new Set(oc.models)], ["fake/claude-haiku-4.5"], "the fallback texts on the cheap model");
  assert.deepEqual(oc.removed, ["child-1"], "the writer's session is removed afterwards");
});

test("runs the scripts in the session's directory, which already includes its subpath", async () => {
  const { repo } = fixture(false);
  writeFileSync(join(repo, "new.txt"), "x\n"); // a change to name the branch after
  const oc = await load(repo, "=== branch\nfeat/sub\nfeat/b\nfeat/c", undefined, [], "packages/app");
  await oc.run("factory:new-branch");
  assert.equal(git(repo, "branch", "--show-current"), "feat/sub");
});

test("/factory:ship ships a small change end to end with the cheap writer", async () => {
  const { repo, gh } = fixture(true);
  writeFileSync(join(repo, "README.md"), "base\nchange\n");
  const reply = ["=== branch", "feat/oc-ship", "=== title", "Add a change", "=== subject", "feat(readme): add a change", "=== body", "## Summary", "Because it's needed."].join("\n");
  const oc = await load(repo, reply);
  await oc.run("factory:ship", "no tag");
  assert.match(oc.reports[0].text, /SHIPPED pr=#7 .* tag=declined /);
  assert.equal(git(repo, "branch", "--show-current"), "main");
  assert.equal(git(repo, "log", "-1", "--format=%s", "feat/oc-ship"), "feat(readme): add a change");
  assert.equal(readFileSync(join(gh, "title"), "utf8"), "Add a change");
  assert.match(readFileSync(join(gh, "merge"), "utf8"), /--subject feat\(readme\): add a change \(#7\)/);
});

test("/factory:open-pr asks which gh account to use through a form", async () => {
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
  git(repo, "switch", "-qc", "feat/oc-account");
  writeFileSync(join(repo, "README.md"), "base\naccount\n");
  const reply = ["=== title", "Pick an account", "=== subject", "feat: pick an account", "=== body", "## Summary", "Why."].join("\n");
  const oc = await load(repo, reply, "b");
  await oc.run("factory:open-pr");
  assert.equal(oc.forms.length, 1);
  const form = oc.forms[0];
  assert.equal(form.sessionID, "s1");
  assert.match(form.title, /Which one should factory use/);
  assert.deepEqual(form.fields[0].options.map((o: { value: string }) => o.value), ["a", "b"]);
  assert.match(oc.reports[0].text, /READY pr=#7 /);
  assert.equal(JSON.parse(readFileSync(join(repo, ".git", "factory.json"), "utf8")).account, "b");
});

test("a cancelled account form stops without opening a PR", async () => {
  const { repo, gh } = fixture(true);
  const remote = git(repo, "remote", "get-url", "origin");
  git(repo, "remote", "set-url", "origin", "git@github.com:o/r.git");
  git(repo, "remote", "set-url", "--push", "origin", remote);
  writeFileSync(join(gh, "logins"), "a b");
  writeFileSync(join(gh, "push"), "a b");
  git(repo, "switch", "-qc", "feat/oc-cancel");
  writeFileSync(join(repo, "README.md"), "base\ncancel\n");
  const oc = await load(repo, "", undefined);
  await oc.run("factory:open-pr");
  assert.match(oc.reports[0].text, /error: no GitHub account chosen/);
});

test("ships the same skills.ts and agents.ts as the other adapters", () => {
  const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
  assert.equal(read("factory/opencode/skills.ts"), read("coding-guides/opencode/skills.ts"));
  assert.equal(read("factory/opencode/agents.ts"), read("architects/opencode/agents.ts"));
});

test("loadSkills skips a skill folder without SKILL.md", () => {
  const dir = tempDir("factory-skills-");
  mkdirSync(join(dir, "broken"));
  mkdirSync(join(dir, "ok"));
  writeFileSync(join(dir, "ok", "SKILL.md"), "---\nname: ok\n---\nbody\n");
  assert.deepEqual(
    loadSkills(dir).map((skill) => skill.id),
    ["ok"],
  );
});

test("loadSkills returns no skills when the skills folder is missing", () => {
  const dir = join(tempDir("factory-skills-"), "skills");
  assert.deepEqual(loadSkills(dir), []);
});

test("loadAgents returns no agents when the agents folder is missing", () => {
  const dir = join(tempDir("factory-agents-"), "agents");
  assert.deepEqual(loadAgents(dir), []);
});

test("package.json makes the plugin directory an OpenCode package at the Claude version", () => {
  const json = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
  const pkg = json("../package.json");
  assert.equal(pkg.type, "module");
  assert.equal(pkg.exports["."], "./opencode/index.ts");
  assert.equal(pkg.version, json("../.claude-plugin/plugin.json").version);
  assert.equal(pkg.dependencies, undefined);
});
