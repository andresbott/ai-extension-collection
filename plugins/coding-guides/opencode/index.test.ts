// Tests for the coding-guides OpenCode glue: a fake plugin context collects the
// hooks and transforms, and the real shared scripts decide tool calls.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock, test } from "node:test";
import { fileURLToPath } from "node:url";

import plugin from "./index.ts";

const SKILLS = fileURLToPath(new URL("../skills/", import.meta.url));
// Listed from disk, not from index.ts, so a guide missing from its list fails.
const CONTEXT = fileURLToPath(new URL("../context/", import.meta.url));

// The shared script needs jq to read the payload, and python3 for the style check.
const HAS_JQ = spawnSync("jq", ["--version"]).status === 0;
const HAS_TOOLS = HAS_JQ && spawnSync("python3", ["--version"]).status === 0;

type Callback = (event: any) => any;

/** A fake OpenCode plugin context; `sessions` maps a session ID to its info. */
async function load(sessions: Record<string, { parentID?: string }> = {}) {
  const hooks = new Map<string, Callback>();
  const skills: any[] = [];
  const commands: any[] = [];
  const prompts: any[] = [];
  let get = async ({ sessionID }: { sessionID: string }): Promise<{ parentID?: string }> => ({ ...sessions[sessionID] });
  const ctx = {
    tool: { hook: async (name: string, cb: Callback) => void hooks.set(`tool.${name}`, cb) },
    session: {
      hook: async (name: string, cb: Callback) => void hooks.set(`session.${name}`, cb),
      get: (input: { sessionID: string }) => get(input),
      prompt: async (input: unknown) => void prompts.push(input),
    },
    skill: {
      transform: async (fn: (editor: any) => void) =>
        fn({ get: (id: string) => skills.find((s) => s.id === id), add: (s: unknown) => void skills.push(s) }),
    },
    command: {
      transform: async (fn: (editor: any) => void) => fn({ add: (c: unknown) => void commands.push(c) }),
    },
  } satisfies Parameters<typeof plugin.setup>[0];
  await plugin.setup(ctx);
  const setGet = (fn: typeof get) => void (get = fn);
  return { hooks, skills, commands, prompts, setGet };
}

test("has a stable plugin id", () => {
  assert.equal(plugin.id, "ai-extension-collection.coding-guides");
});

test("registers the bundled skills from their SKILL.md files", async () => {
  const { skills } = await load();
  const tldr = skills.find((s) => s.id === "tldr");
  assert.ok(tldr, "tldr is missing");
  assert.equal(tldr.name, "tldr");
  assert.match(tldr.description, /^Use when you want a short executive summary/);
  assert.equal(tldr.path, `${SKILLS}tldr/SKILL.md`);
  assert.ok(readFileSync(tldr.path, "utf8").endsWith(tldr.content));
  assert.doesNotMatch(tldr.content, /^---/);
  assert.ok(skills.some((s) => s.id === "explain"), "explain is missing");
});

test("keeps the skills user-invoked, as disable-model-invocation says", async () => {
  const { skills } = await load();
  for (const skill of skills) assert.equal(skill.autoinvoke, false, `${skill.id} would auto-invoke`);
});

test("adds /tldr and /explain commands that prompt the session with the skill", async () => {
  const { commands, prompts } = await load();
  assert.deepEqual(commands.map((c) => c.name).sort(), ["explain", "tldr"]);
  const tldr = commands.find((c) => c.name === "tldr");
  assert.match(tldr.description, /executive summary/);
  await tldr.execute({ sessionID: "s1", prompt: { text: "the release plan" }, delivery: "queue" });
  assert.deepEqual(prompts, [
    { text: "the release plan", skills: [{ id: "tldr" }], sessionID: "s1", delivery: "queue" },
  ]);
});

test("a bare /tldr still sends a prompt that names the skill", async () => {
  const { commands, prompts } = await load();
  await commands.find((c) => c.name === "tldr").execute({ sessionID: "s1", prompt: { text: "" }, delivery: "queue" });
  assert.match(prompts[0].text, /tldr/);
});

/** Runs the execute.before hook; resolves to the thrown reason, or undefined when allowed. */
async function toolCall(tool: string, input: Record<string, unknown>): Promise<string | undefined> {
  const { hooks } = await load();
  try {
    await hooks.get("tool.execute.before")!({ tool, input, sessionID: "s1", agent: "build" });
    return undefined;
  } catch (error) {
    return (error as Error).message;
  }
}

test("blocks a multi-paragraph commit with the script's reason", { skip: !HAS_JQ && "jq not installed" }, async () => {
  const reason = await toolCall("shell", { command: 'git commit -m "feat: x" -m "the body"' });
  assert.match(reason ?? "", /BLOCKED by coding-guides: multiple -m flags/);
  assert.match(reason ?? "", /git commit -m "<type>: one-line summary"/);
});

test("allows a one-line commit", { skip: !HAS_JQ && "jq not installed" }, async () => {
  assert.equal(await toolCall("shell", { command: 'git commit -m "feat: x"' }), undefined);
});

test("leaves other tools alone", async () => {
  assert.equal(await toolCall("read", { command: 'git commit -m "a" -m "b"' }), undefined);
});

test("blocks a subagent brief that breaks the writing rules", { skip: !HAS_TOOLS && "jq or python3 missing" }, async () => {
  const long = `${"word ".repeat(40).trim()}.`;
  const reason = await toolCall("subagent", { agent: "general", description: "x", prompt: long });
  assert.match(reason ?? "", /subagent brief breaks the plain-technical-English rules/);
  assert.match(reason ?? "", /sentence has 40 words/);
});

const guide = (name: string) => readFileSync(join(CONTEXT, name), "utf8");

/** Runs the context hook for one model call; returns the system text the plugin added. */
async function context(sessionID: string, agent: string, messages: unknown[] = [], loaded?: Awaited<ReturnType<typeof load>>) {
  const { hooks } = loaded ?? (await load({ child: { parentID: "root" } }));
  const event = { sessionID, agent, system: [{ type: "text", text: "base" }], messages };
  await hooks.get("session.context")!(event);
  assert.deepEqual(event.system[0], { type: "text", text: "base" });
  return event.system
    .slice(1)
    .map((part) => {
      assert.equal(part.type, "text");
      return part.text;
    })
    .join("\n");
}

test("gives a main session every context file", async () => {
  const text = await context("root", "build");
  const files = readdirSync(CONTEXT).filter((name) => name.endsWith(".md"));
  assert.ok(files.length > 0);
  for (const name of files) assert.ok(text.includes(guide(name)), `${name} is missing`);
});

test("gives a subagent session only the code-writing guides", async () => {
  const text = await context("child", "general");
  assert.ok(text.includes(guide("tools-and-git.md")));
  assert.ok(text.includes(guide("code-structure.md")));
  assert.ok(!text.includes(guide("working-with-the-user.md")));
  assert.ok(!text.includes(guide("pull-requests.md")));
});

test("a failed session lookup gives the main-session guides and is retried", async () => {
  const loaded = await load();
  let calls = 0;
  const ctx = { parentID: "root" };
  const get = async () => {
    calls += 1;
    if (calls === 1) throw new Error("server busy");
    return ctx;
  };
  loaded.setGet(get);
  assert.ok((await context("child", "general", [], loaded)).includes(guide("working-with-the-user.md")));
  assert.ok(!(await context("child", "general", [], loaded)).includes(guide("working-with-the-user.md")));
  assert.equal(calls, 2);
});

test("gives the read-only explore agent no guides", async () => {
  assert.equal(await context("child", "explore"), "");
});

// factory starts pr-writer in a session with no parent; it has its own PR rules.
test("gives factory's pr-writer agent no guides, even in a main session", async () => {
  assert.equal(await context("root", "pr-writer"), "");
});

const LONG = `${"word ".repeat(40).trim()}.`;
const text = (value: string) => ({ type: "text", text: value });
/** A user message from a real prompt: the prompt hook marked it. */
const prompt = (value: string) => ({ role: "user", content: [text(value)], metadata: { codingGuidesPrompt: true } });
/** A history whose previous reply has one over-long sentence, split over two assistant messages. */
const HISTORY = [
  prompt("first question"),
  { role: "assistant", content: [text("Short start.")] },
  { role: "tool", content: [] },
  { role: "assistant", content: [{ type: "tool-call" }, text(LONG)] },
  prompt("next question"),
];
const NOTICE = /Your previous reply broke the plain-technical-English rules/;

test("marks a real prompt and keeps its other metadata", async () => {
  const { hooks } = await load();
  const event = { sessionID: "root", prompt: { text: "next" }, metadata: { source: "tui" } };
  await hooks.get("session.prompt")!(event);
  assert.deepEqual(event.metadata, { source: "tui", codingGuidesPrompt: true });
});

// OpenCode also gives role user to shell commands, factory reports, and other
// synthetic messages; they never pass the prompt hook, so they carry no marker.
test("skips synthetic user messages when finding the previous reply", { skip: !HAS_TOOLS && "python3 missing" }, async () => {
  const loaded = await load();
  await loaded.hooks.get("session.prompt")!({ sessionID: "root", prompt: { text: "next question" } });
  const history = [
    HISTORY[0],
    { role: "assistant", content: [text(LONG)] },
    HISTORY[4],
    { role: "user", content: [text("<factory report>")] },
  ];
  assert.match(await context("root", "build", history, loaded), NOTICE);
});

test("keeps the reply text around a synthetic user message", { skip: !HAS_TOOLS && "python3 missing" }, async () => {
  const loaded = await load();
  await loaded.hooks.get("session.prompt")!({ sessionID: "root", prompt: { text: "next question" } });
  const history = [
    HISTORY[0],
    { role: "assistant", content: [text(LONG)] },
    { role: "user", content: [text("$ ls")] },
    { role: "assistant", content: [text("Short start.")] },
    HISTORY[4],
  ];
  assert.match(await context("root", "build", history, loaded), /- sentence has 40 words/);
});

test("hands the previous reply's style problems to the next turn", { skip: !HAS_TOOLS && "python3 missing" }, async () => {
  const loaded = await load({ child: { parentID: "root" } });
  await loaded.hooks.get("session.prompt")!({ sessionID: "root", prompt: { text: "next question" } });
  const first = await context("root", "build", HISTORY, loaded);
  assert.match(first, NOTICE);
  assert.match(first, /- sentence has 40 words/);
  // Later model calls in the same turn keep the findings.
  assert.equal(await context("root", "build", [...HISTORY, { role: "assistant", content: [text("ok")] }], loaded), first);
});

test("a skipped agent gets no notice and leaves the check for the next call", { skip: !HAS_TOOLS && "python3 missing" }, async () => {
  const loaded = await load();
  await loaded.hooks.get("session.prompt")!({ sessionID: "root", prompt: { text: "next question" } });
  // A clean history: a skipped call that still ran the check would use up the mark.
  assert.equal(await context("root", "pr-writer", [], loaded), "");
  assert.match(await context("root", "build", HISTORY, loaded), NOTICE);
});

test("adds no notice when the previous reply is clean", { skip: !HAS_TOOLS && "python3 missing" }, async () => {
  const loaded = await load();
  await loaded.hooks.get("session.prompt")!({ sessionID: "root", prompt: { text: "next" } });
  const clean = [HISTORY[0], { role: "assistant", content: [text("The tests pass.")] }, HISTORY[4]];
  assert.doesNotMatch(await context("root", "build", clean, loaded), NOTICE);
});

test("does not check replies in a subagent session", { skip: !HAS_TOOLS && "python3 missing" }, async () => {
  const loaded = await load({ child: { parentID: "root" } });
  await loaded.hooks.get("session.prompt")!({ sessionID: "child", prompt: { text: "next" } });
  assert.doesNotMatch(await context("child", "general", HISTORY, loaded), NOTICE);
});

test("allows a plain subagent brief", { skip: !HAS_TOOLS && "jq or python3 missing" }, async () => {
  const reason = await toolCall("subagent", { agent: "general", description: "x", prompt: "Read the README. Report the plugins." });
  assert.equal(reason, undefined);
});

/**
 * Runs `call` with a stub `name` on PATH that sleeps, then runs `then`.
 * Resolves to whether a timer fired while the call was pending, and what the
 * call threw (undefined when it did not).
 */
async function withSlowStub(name: string, then: string, call: () => Promise<unknown>) {
  const bin = mkdtempSync(join(tmpdir(), "coding-guides-opencode-"));
  writeFileSync(join(bin, name), `#!/bin/sh\nsleep 0.5\n${then}\n`, { mode: 0o755 });
  const path = process.env.PATH;
  process.env.PATH = `${bin}:${path}`;
  try {
    let done = false;
    let firedWhilePending = false;
    const timer = new Promise<void>((resolve) =>
      setTimeout(() => {
        firedWhilePending = !done;
        resolve();
      }, 50),
    );
    let thrown: string | undefined;
    await Promise.resolve()
      .then(call)
      .catch((error: Error) => void (thrown = error.message))
      .finally(() => (done = true));
    await timer;
    return { firedWhilePending, thrown };
  } finally {
    process.env.PATH = path;
    rmSync(bin, { recursive: true, force: true });
  }
}

const stubFolders = () => readdirSync(tmpdir()).filter((name) => name.startsWith("coding-guides-opencode-"));

test("the slow stub helper removes its folder", async () => {
  const before = stubFolders();
  await withSlowStub("python3", "exit 0", async () => {});
  assert.deepEqual(stubFolders(), before);
});

/** Runs `call` with the hook time limit set to `seconds`, then restores the old value. */
async function withHookTimeout<T>(seconds: string, call: () => Promise<T>): Promise<T> {
  const old = process.env.CODING_GUIDES_HOOK_TIMEOUT;
  process.env.CODING_GUIDES_HOOK_TIMEOUT = seconds;
  try {
    return await call();
  } finally {
    if (old === undefined) delete process.env.CODING_GUIDES_HOOK_TIMEOUT;
    else process.env.CODING_GUIDES_HOOK_TIMEOUT = old;
  }
}

test("a hung PreToolUse script runs into the time limit and the call is allowed", async () => {
  const { hooks } = await load();
  const started = Date.now();
  const { thrown } = await withHookTimeout("0.2", () =>
    withSlowStub("bash", "sleep 30; echo 'BLOCKED: late' >&2; exit 2", () =>
      hooks.get("tool.execute.before")!({ tool: "shell", input: { command: "ls" }, sessionID: "s1", agent: "build" }),
    ),
  );
  assert.equal(thrown, undefined);
  assert.ok(Date.now() - started < 5000, `the hook took ${Date.now() - started} ms`);
});

/** Whether a process with this PID still exists (a reaped one does not). */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    assert.equal((error as NodeJS.ErrnoException).code, "ESRCH");
    return false;
  }
}

test("a timed-out script that ignores SIGTERM is killed with the processes it started", async () => {
  const bin = mkdtempSync(join(tmpdir(), "coding-guides-opencode-"));
  const pids = join(bin, "pids");
  // The stub ignores SIGTERM, starts a background sleep (which inherits that),
  // writes its own PID and the sleep's, and waits.
  writeFileSync(join(bin, "bash"), `#!/bin/sh\ntrap '' TERM\nsleep 30 &\necho "$$ $!" > '${pids}'\nwait\n`, { mode: 0o755 });
  const path = process.env.PATH;
  process.env.PATH = `${bin}:${path}`;
  let started: number[] = [];
  try {
    const { hooks } = await load();
    await withHookTimeout("0.2", () =>
      hooks.get("tool.execute.before")!({ tool: "shell", input: { command: "ls" }, sessionID: "s1", agent: "build" }),
    );
    process.env.PATH = path;
    started = readFileSync(pids, "utf8").trim().split(" ").map(Number);
    assert.equal(started.length, 2);
    await new Promise((resolve) => setTimeout(resolve, 2000));
    for (const pid of started) assert.equal(alive(pid), false, `process ${pid} outlived the time limit`);
  } finally {
    process.env.PATH = path;
    for (const pid of started) if (alive(pid)) process.kill(pid, "SIGKILL");
    rmSync(bin, { recursive: true, force: true });
  }
});

// The kill runs in a timer inside the OpenCode server, where a throw would crash it.
// EPERM is a group we may not signal; ESRCH is what Windows may report for a negative PID.
for (const code of ["EPERM", "ESRCH"]) {
  test(`a timed-out script whose group cannot be signalled (${code}) is still ended and the call is allowed`, async () => {
    const kill = process.kill.bind(process);
    let stubPid: number | undefined;
    const killMock = mock.method(process, "kill", (pid: number, signal?: string | number) => {
      if (pid < 0) {
        stubPid = -pid;
        throw Object.assign(new Error(`kill ${code}`), { code });
      }
      return kill(pid, signal);
    });
    const uncaught: unknown[] = [];
    const onUncaught = (error: unknown) => void uncaught.push(error);
    process.on("uncaughtException", onUncaught);
    try {
      const { hooks } = await load();
      const started = Date.now();
      const { thrown } = await withHookTimeout("0.2", () =>
        withSlowStub("bash", "exec sleep 10", () =>
          hooks.get("tool.execute.before")!({ tool: "shell", input: { command: "ls" }, sessionID: "s1", agent: "build" }),
        ),
      );
      assert.ok(Date.now() - started < 5000, `the hook took ${Date.now() - started} ms`);
      assert.equal(thrown, undefined);
      // Wait out the grace period, so the SIGKILL attempt runs too.
      await new Promise((resolve) => setTimeout(resolve, 1500));
      assert.deepEqual(uncaught, []);
      assert.ok(stubPid !== undefined, "the group kill was never tried");
      assert.equal(alive(stubPid), false, `the stub ${stubPid} outlived the time limit`);
    } finally {
      killMock.mock.restore();
      process.off("uncaughtException", onUncaught);
      if (stubPid !== undefined && alive(stubPid)) process.kill(stubPid, "SIGKILL");
    }
  });
}

test("a hung style check runs into the time limit and adds no notice", async () => {
  const loaded = await load();
  await loaded.hooks.get("session.prompt")!({ sessionID: "root", prompt: { text: "next question" } });
  let found = "";
  const started = Date.now();
  const { thrown } = await withHookTimeout("0.2", () =>
    withSlowStub("python3", "sleep 30; echo 'late finding'; exit 1", async () => {
      found = await context("root", "build", HISTORY, loaded);
    }),
  );
  assert.equal(thrown, undefined);
  assert.doesNotMatch(found, NOTICE);
  assert.ok(Date.now() - started < 5000, `the hook took ${Date.now() - started} ms`);
});

test("a style finding split across two writes keeps its UTF-8 characters", async () => {
  const loaded = await load();
  await loaded.hooks.get("session.prompt")!({ sessionID: "root", prompt: { text: "next" } });
  let found = "";
  // é is the two bytes \303\251; the sleep makes them arrive as two chunks.
  await withSlowStub("python3", "printf '\\303'; sleep 0.1; printf '\\251\\n'; exit 1", async () => {
    found = await context("root", "build", HISTORY, loaded);
  });
  assert.match(found, /- é/);
});

test("a missing bash or python3 allows the call and adds no notice", async () => {
  const empty = mkdtempSync(join(tmpdir(), "coding-guides-opencode-"));
  const path = process.env.PATH;
  process.env.PATH = empty;
  try {
    const loaded = await load();
    await loaded.hooks.get("tool.execute.before")!({
      tool: "shell",
      input: { command: 'git commit -m "feat: x" -m "the body"' },
      sessionID: "s1",
      agent: "build",
    });
    await loaded.hooks.get("session.prompt")!({ sessionID: "root", prompt: { text: "next question" } });
    assert.doesNotMatch(await context("root", "build", HISTORY, loaded), NOTICE);
  } finally {
    process.env.PATH = path;
    rmSync(empty, { recursive: true, force: true });
  }
});

// The plugin runs inside the OpenCode server; a slow hook script must not stall other sessions.
test("a slow PreToolUse script does not block the server, and its block still throws", async () => {
  const { hooks } = await load();
  const { firedWhilePending, thrown } = await withSlowStub("bash", "echo 'BLOCKED: slow' >&2; exit 2", () =>
    hooks.get("tool.execute.before")!({ tool: "shell", input: { command: "ls" }, sessionID: "s1", agent: "build" }),
  );
  assert.equal(firedWhilePending, true, "the hook blocked the event loop");
  assert.equal(thrown, "BLOCKED: slow");
});

test("a slow style check does not block the server, and its findings still arrive", async () => {
  const loaded = await load();
  await loaded.hooks.get("session.prompt")!({ sessionID: "root", prompt: { text: "next" } });
  let found = "";
  const { firedWhilePending, thrown } = await withSlowStub("python3", "echo 'slow finding'; exit 1", async () => {
    found = await context("root", "build", HISTORY, loaded);
  });
  assert.equal(thrown, undefined);
  assert.equal(firedWhilePending, true, "the hook blocked the event loop");
  assert.match(found, /- slow finding/);
});

test("package.json makes the plugin directory an OpenCode package at the Claude version", () => {
  const json = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
  const pkg = json("../package.json");
  assert.equal(pkg.type, "module");
  assert.equal(pkg.exports["."], "./opencode/index.ts");
  assert.equal(pkg.version, json("../.claude-plugin/plugin.json").version);
  assert.equal(pkg.dependencies, undefined);
});
