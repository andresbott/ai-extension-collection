// factory for OpenCode: the same commands, skill, and pr-writer agent as Claude
// Code and pi, from the same files.
//
// - The prompt commands (/factory:auto-deliver, and so on) send their shared
//   Claude Code command file (commands/<name>.md) to the session as the user's
//   message, with the plugin root and arguments filled in.
// - The git commands (/factory:new-branch, /factory:open-pr, /factory:ship) run
//   pi's harness-free flows (../pi/flow.ts) bound to OpenCode: the bundled
//   scripts run in the session's directory, short texts come from a cheap
//   one-shot model call, the account and tag questions are forms, and
//   complex PR texts come from the pr-writer agent in a session of its own on
//   the session's model. The report joins the session without starting a turn.
//
// FACTORY_CHEAP_MODEL / FACTORY_EXPERT_MODEL (`provider/id` or a bare id)
// optionally override either model, and FACTORY_EXPERT_TIMEOUT the expert's
// time limit in seconds, as in pi.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { Plugin } from "@opencode/plugin";

import { newBranch, ship, type Deps, type Script, type ScriptResult } from "../pi/flow.ts";
import { WRITE_SYSTEM_PROMPT, expandCommand, expertTimeoutMs, frontmatterField, parseTexts } from "../pi/protocol.ts";
import { type AgentEditor, addAgents, loadAgents } from "./agents.ts";
import { type ModelRef, findModel, pickCheapModel } from "./models.ts";
import { loadSkills } from "./skills.ts";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const SCRIPTS = join(ROOT, "scripts");
const COMMAND_FILES = join(ROOT, "commands");
const PR_WRITER = "pr-writer";

// One run may wait on CI far longer than Claude's 540s tool-call cap, as in pi.
const RUN_BUDGET = "3600";
const FORM_TIMEOUT_MS = 30 * 60_000;
const FORM_POLL_MS = 1_000;
const DIAGNOSE_PROMPT = "In one sentence, name the most likely cause of this failure. Do not suggest or attempt a fix.";

/** Commands the session model carries out: the command file is the prompt. */
const PROMPT_COMMANDS = ["auto-deliver", "auto-improve", "review-branch", "review-pr"];

type Flow = (deps: Deps, args: string) => Promise<string>;
const COMMANDS: [name: string, description: string, flow: Flow][] = [
  ["new-branch", "Move off main/master onto a feature branch (no-op on a feature branch)", newBranch],
  [
    "open-pr",
    "Open (or reuse) a PR and wait for green CI: branch, verify, commit, push, open PR, watch CI. Never merges. Args: [branch] [target <base branch>]",
    (deps, args) => ship(deps, args, "pr"),
  ],
  [
    "ship",
    "Ship the current work: branch, verify, commit, push, PR, CI, squash-merge, sync, clean up, then offer a tag. Args: [branch] [tag=<semver> | no tag] [deleteRemote=true]",
    (deps, args) => ship(deps, args, "ship"),
  ],
];

type Prompt = { text: string };
type Delivery = "steer" | "queue";
type Invocation = { sessionID: string; prompt: Prompt; delivery: Delivery };
type FormField = { key: string; type: "string"; title: string; required: boolean; options: { value: string; label: string }[] };
type FormState = { status: "pending" } | { status: "answered"; answer: Record<string, unknown> } | { status: "cancelled" };

/** The parts of OpenCode's plugin context this plugin uses. */
type Context = {
  session: {
    get: (input: { sessionID: string }) => Promise<{ model?: ModelRef; location: { directory: string } }>;
    prompt: (input: Prompt & { sessionID: string; delivery?: Delivery }) => Promise<unknown>;
    synthetic: (input: { sessionID: string; text: string; description?: string; resume?: boolean }) => Promise<unknown>;
    create: (input: { agent: string; title: string; location: { directory: string }; model?: ModelRef }) => Promise<{ id: string }>;
    remove: (input: { sessionID: string }) => Promise<unknown>;
    wait: (input: { sessionID: string }) => Promise<unknown>;
    interrupt: (input: { sessionID: string }) => Promise<unknown>;
    form: {
      create: (input: { sessionID: string; title: string; fields: readonly [FormField, ...FormField[]] }) => Promise<{ id: string }>;
      get: (input: { sessionID: string; formID: string }) => Promise<{ state: FormState }>;
    };
  };
  experimental: { generate: { text: (input: { prompt: string; model?: ModelRef }) => Promise<{ text: string }> } };
  model: { list: () => Promise<{ data: ModelRef[] }> };
  command: {
    transform: (
      fn: (editor: { add: (command: { name: string; description?: string; execute: (input: Invocation) => Promise<void> }) => void }) => void,
    ) => Promise<unknown>;
  };
  // `add` stays a method: OpenCode's Skill.Info has branded fields and loadSkills returns plain strings, so a property would need a cast.
  skill: { transform: (fn: (editor: { get: (id: string) => unknown; add(skill: unknown): void }) => void) => Promise<unknown> };
  agent: { transform: (fn: (editor: AgentEditor) => void) => Promise<unknown> };
};

export default {
  id: "ai-extension-collection.factory",
  async setup(ctx: Context) {
    const skills = loadSkills(join(ROOT, "skills"));
    await ctx.skill.transform((editor) => {
      for (const skill of skills) if (!editor.get(skill.id)) editor.add(skill);
    });
    // pr-writer is internal to the git commands, so the model never picks it.
    const agents = loadAgents(join(ROOT, "agents"));
    await ctx.agent.transform((editor) => addAgents(editor, agents, { hidden: true }));

    let busy = false;
    await ctx.command.transform((editor) => {
      for (const name of PROMPT_COMMANDS) {
        const file = join(COMMAND_FILES, `${name}.md`);
        editor.add({
          name: `factory:${name}`,
          description: frontmatterField(readFileSync(file, "utf8"), "description") ?? name,
          async execute({ sessionID, prompt, delivery }) {
            const text = expandCommand(readFileSync(file, "utf8"), ROOT, prompt.text.trim());
            await ctx.session.prompt({ ...prompt, text, sessionID, delivery });
          },
        });
      }

      for (const [name, description, flow] of COMMANDS) {
        editor.add({
          name: `factory:${name}`,
          description,
          async execute({ sessionID, prompt }) {
            let report: string;
            if (busy) {
              report = "error: factory is already running";
            } else {
              busy = true;
              try {
                report = await flow(await makeDeps(ctx, sessionID), prompt.text.trim());
              } catch (err) {
                report = `error: ${err instanceof Error ? err.message : String(err)}`;
              } finally {
                busy = false;
              }
            }
            // Into the session without a model turn, so the user can ask about a failure afterwards.
            await ctx.session.synthetic({
              sessionID,
              text: `**/factory:${name}**\n\n${report}`,
              description: `/factory:${name}`,
              resume: false,
            });
          },
        });
      }
    });
  },
} satisfies Plugin.Plugin;

async function makeDeps(ctx: Context, sessionID: string): Promise<Deps> {
  const session = await ctx.session.get({ sessionID });
  // The full working directory; the session's subpath is only relative to the project root.
  const cwd = session.location.directory;
  const cheap = async () => resolveModel(await ctx.model.list().then((r) => r.data), "FACTORY_CHEAP_MODEL", session.model);
  const complete = async (system: string, text: string) =>
    (await ctx.experimental.generate.text({ prompt: `${system}\n\n${text}`, model: await cheap() })).text;
  return {
    script: (name, args, opts) => runScript(cwd, name, args, opts),
    write: async (context, keys) => parseTexts(await complete(WRITE_SYSTEM_PROMPT, context), keys),
    expert: (base) => runExpert(ctx, cwd, base, session.model),
    select: (title, options) => select(ctx, sessionID, title, options),
    diagnose: async (failure) => {
      try {
        return (await complete(DIAGNOSE_PROMPT, failure)).trim() || undefined;
      } catch {
        return undefined;
      }
    },
    // OpenCode has no widget for a command's progress; the report says how it went.
    progress: () => {},
  };
}

/** Run a bundled script in the session's directory. */
function runScript(
  cwd: string,
  name: Script,
  args: string[],
  opts: { stdin?: string; env?: Record<string, string> } | undefined,
): Promise<ScriptResult> {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, FACTORY_CMD_RUN_BUDGET: process.env.FACTORY_CMD_RUN_BUDGET ?? RUN_BUDGET, ...opts?.env };
    const child = spawn("bash", [join(SCRIPTS, name), ...args], { cwd, env });
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk: Buffer) => (out += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (err += chunk.toString()));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code: code ?? 1, out: out || err }));
    child.stdin.end(opts?.stdin ?? "");
  });
}

/**
 * The model for a cheap one-shot call: the env override if set, else a cheap
 * available model (see ./models.ts), else the session's model.
 */
function resolveModel(available: ModelRef[], envName: string, sessionModel?: ModelRef): ModelRef | undefined {
  const spec = process.env[envName]?.trim();
  if (spec) {
    const model = findModel(available, spec);
    if (!model) throw new Error(`${envName}=${spec} is not an available model`);
    return model;
  }
  return pickCheapModel(available, sessionModel?.providerID) ?? sessionModel;
}

/** One pick from a form; undefined when the user cancels or does not answer in time. */
async function select(ctx: Context, sessionID: string, title: string, options: string[]): Promise<string | undefined> {
  const form = await ctx.session.form.create({
    sessionID,
    title,
    fields: [{ key: "choice", type: "string", title, required: true, options: options.map((o) => ({ value: o, label: o })) }],
  });
  const deadline = Date.now() + FORM_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const { state } = await ctx.session.form.get({ sessionID, formID: form.id });
    if (state.status === "answered") {
      const choice = state.answer.choice;
      return typeof choice === "string" ? choice : undefined;
    }
    if (state.status === "cancelled") return undefined;
    await new Promise((resolve) => setTimeout(resolve, FORM_POLL_MS));
  }
  return undefined;
}

/**
 * pr-writer in a session of its own on the stronger model; it saves the draft
 * itself. Not a child of the user's session: OpenCode hands a child's last
 * reply to its parent, which would start a model turn there.
 */
async function runExpert(ctx: Context, cwd: string, base: string, sessionModel?: ModelRef): Promise<boolean> {
  const spec = process.env.FACTORY_EXPERT_MODEL?.trim();
  let model = sessionModel;
  if (spec) {
    // Models that cannot be listed: no draft, the cheap writer takes over.
    const available = await ctx.model.list().then((r) => r.data, () => undefined);
    if (!available) return draftSaved(cwd);
    model = findModel(available, spec);
    // A typo stops the run with this error, as FACTORY_CHEAP_MODEL does.
    if (!model) throw new Error(`FACTORY_EXPERT_MODEL=${spec} is not an available model`);
  }
  let child: { id: string } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    child = await ctx.session.create({
      agent: PR_WRITER,
      title: "factory: write the pull request",
      location: { directory: cwd },
      ...(model ? { model } : {}),
    });
    const sessionID = child.id;
    await ctx.session.prompt({ sessionID, text: `Base: ${base}. Draft command: ${join(SCRIPTS, "ship.sh")} draft` });
    const timeout = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), expertTimeoutMs(process.env.FACTORY_EXPERT_TIMEOUT));
      timer.unref(); // the timer alone must not keep the process alive
    });
    if ((await Promise.race([ctx.session.wait({ sessionID }), timeout])) === "timeout") {
      await ctx.session.interrupt({ sessionID }).catch(() => {});
    }
  } catch {
    // A failed child saves no draft; the cheap writer takes over.
  } finally {
    clearTimeout(timer);
    if (child) await ctx.session.remove({ sessionID: child.id }).catch(() => {});
  }
  return draftSaved(cwd);
}

/** ship.sh draft writes the title into <git-dir>/factory/. */
function draftSaved(cwd: string): boolean {
  try {
    const gitDir = execFileSync("git", ["rev-parse", "--absolute-git-dir"], { cwd, encoding: "utf8" }).trim();
    return existsSync(join(gitDir, "factory", "title"));
  } catch {
    return false;
  }
}
