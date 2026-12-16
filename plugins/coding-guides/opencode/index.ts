// coding-guides for OpenCode: the same standing guides, hard rules, and skills
// as the Claude Code hooks, from the same files. The context hook adds the
// guides to the system prompt before each model call (Claude: SessionStart and
// SubagentStart). execute.before runs shell commands and subagent briefs
// through the shared PreToolUse script and rejects what it blocks (Claude:
// PreToolUse). After each new prompt, the first model call checks the previous
// reply with the shared style checker and that turn gets the findings (Claude:
// Stop and UserPromptSubmit). /tldr and /explain run the skills of the same
// name, because OpenCode lists skills under @, not /.
//
// CODING_GUIDES_HOOK_TIMEOUT limits each hook script, in seconds (default 60);
// a script past the limit is killed and the call goes ahead with no findings.
// So a timed-out check allows the command: one it would block, such as a
// multi-line commit message, still runs.
import { type ChildProcess, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { Plugin } from "@opencode/plugin";

import { loadSkills } from "./skills.ts";
import { hookTimeoutMs } from "./timeout.ts";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const PRE_TOOL_USE = join(ROOT, "hooks", "coding-guides-pre-tool-use.sh");
const STYLE_CHECK = join(ROOT, "hooks", "style-check.py");
/** The guides in reading order. A subagent gets only the ones about writing code. */
const GUIDES = ["working-with-the-user.md", "tools-and-git.md", "pull-requests.md", "code-structure.md"];
const SUBAGENT_GUIDES = ["tools-and-git.md", "code-structure.md"];
/**
 * Agents that get no guides: built-in agents that never write code, and
 * factory's pr-writer, which has its own PR rules (Claude: inject-guides.sh).
 */
const SKIPPED_AGENTS = ["explore", "compaction", "title", "summary", "pr-writer"];
/** Skills that also get a slash command. */
const COMMANDS = ["tldr", "explain"];
/** OpenCode tool → the Claude Code tool name and input field the shared script reads. */
const CHECKED_TOOLS: Record<string, { name: string; field: string }> = {
  shell: { name: "Bash", field: "command" },
  subagent: { name: "Task", field: "prompt" },
};

type RunResult = { status: number | null; stdout: string; stderr: string };

/** How long a timed-out command's process group gets after SIGTERM before SIGKILL, in ms. */
const KILL_GRACE_MS = 1000;

/**
 * Sends `signal` to `child`'s process group (group leader `pid`); never throws,
 * because it runs in a timer, where a throw would crash the OpenCode server. A
 * group that is already gone is fine. When the group cannot be signalled (EPERM,
 * or no process groups on Windows), only `child` gets the signal.
 */
function killGroup(pid: number, signal: NodeJS.Signals, child: ChildProcess): void {
  try {
    process.kill(-pid, signal);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ESRCH") return;
    try {
      child.kill(signal);
    } catch {
      // Nothing more to try; the call goes ahead either way.
    }
  }
}

/**
 * Runs a command fed `input` on stdin, without blocking the OpenCode server.
 * The status is null when the command could not start or ran past
 * CODING_GUIDES_HOOK_TIMEOUT; a command past the limit is killed, with every
 * process it started.
 */
function run(command: string, args: string[], input: string): Promise<RunResult> {
  return new Promise((resolve) => {
    // Its own process group, so a timeout reaches the processes it starts too.
    const child = spawn(command, args, { detached: true });
    let stdout = "";
    let stderr = "";
    const finish = (result: RunResult) => {
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      const pid = child.pid;
      if (pid !== undefined) {
        killGroup(pid, "SIGTERM", child);
        // A process that ignores SIGTERM gets SIGKILL after a grace period.
        setTimeout(() => killGroup(pid, "SIGKILL", child), KILL_GRACE_MS).unref();
      }
      // A process the script started may still hold the pipes open; stop
      // reading them so they neither delay the result nor keep node alive.
      child.stdout.destroy();
      child.stderr.destroy();
      finish({ status: null, stdout, stderr });
    }, hookTimeoutMs(process.env.CODING_GUIDES_HOOK_TIMEOUT));
    timer.unref(); // the timer alone must not keep the process alive
    // Decode as UTF-8 across chunks, so a character split between two reads stays whole.
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => (stdout += chunk));
    child.stderr.on("data", (chunk: string) => (stderr += chunk));
    child.on("error", () => finish({ status: null, stdout, stderr }));
    child.on("close", (status) => finish({ status, stdout, stderr }));
    // A command that exits without reading its input must not fail the hook.
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

/**
 * Runs the shared PreToolUse script on an OpenCode tool call, fed the payload
 * Claude Code sends. Returns the block reason (exit 2, the script's stderr);
 * anything else, including a missing bash, allows.
 */
async function checkTool(tool: string, input: unknown): Promise<string | undefined> {
  const checked = CHECKED_TOOLS[tool];
  const value = (input as Record<string, unknown> | undefined)?.[checked?.field ?? ""];
  if (!checked || typeof value !== "string") return undefined;
  const payload = JSON.stringify({ tool_name: checked.name, tool_input: { [checked.field]: value } });
  const result = await run("bash", [PRE_TOOL_USE], payload);
  return result.status === 2 ? result.stderr.trim() : undefined;
}

/**
 * Runs the shared style checker on a reply. Returns its findings, one per
 * line; empty when the reply is clean or python3 is missing.
 */
async function checkStyle(text: string): Promise<string[]> {
  const result = await run("python3", ["-I", STYLE_CHECK, "text"], text);
  if (result.status !== 1) return [];
  return result.stdout.split("\n").filter((line) => line.trim() !== "");
}

type Message = { role?: string; content?: unknown; metadata?: Record<string, unknown> };

/**
 * Metadata key the prompt hook sets on a real prompt. OpenCode also gives role
 * user to shell commands, synthetic reports, and compaction; those never pass
 * the prompt hook, so they lack it.
 */
const PROMPT_MARKER = "codingGuidesPrompt";

/** The assistant text between the last two real prompts: the reply to the previous prompt. */
function previousReply(messages: Message[]): string {
  const prompts = messages.flatMap((message, index) =>
    message.role === "user" && message.metadata?.[PROMPT_MARKER] === true ? [index] : [],
  );
  if (prompts.length < 2) return "";
  const parts: string[] = [];
  for (const message of messages.slice(prompts.at(-2)! + 1, prompts.at(-1))) {
    if (message.role !== "assistant" || !Array.isArray(message.content)) continue;
    for (const part of message.content as { type?: string; text?: unknown }[]) {
      if (part?.type === "text" && typeof part.text === "string") parts.push(part.text);
    }
  }
  return parts.join("\n\n");
}

/** The guide text for one session; read on each call so edits apply without a restart. */
function guides(subagent: boolean): string {
  return (subagent ? SUBAGENT_GUIDES : GUIDES).map((name) => readFileSync(join(ROOT, "context", name), "utf8")).join("\n");
}

type Prompt = { text: string; skills?: readonly { id: string }[] };
type Delivery = "steer" | "queue";

/** The parts of OpenCode's plugin context this plugin uses. */
type Context = {
  tool: { hook: (name: "execute.before", fn: (event: { tool: string; input: unknown }) => Promise<void>) => Promise<unknown> };
  session: {
    hook: ((name: "prompt", fn: (event: { sessionID: string; metadata?: Record<string, unknown> }) => void) => Promise<unknown>) &
      ((
        name: "context",
        fn: (event: {
          sessionID: string;
          agent: string;
          system: { type: "text"; text: string }[];
          messages: Message[];
        }) => Promise<void>,
      ) => Promise<unknown>);
    get: (input: { sessionID: string }) => Promise<{ parentID?: string }>;
    prompt: (input: Prompt & { sessionID: string; delivery: Delivery }) => Promise<unknown>;
  };
  // `add` stays a method: OpenCode's Skill.Info has branded fields and loadSkills returns plain strings, so a property would need a cast.
  skill: { transform: (fn: (editor: { get: (id: string) => unknown; add(skill: unknown): void }) => void) => Promise<unknown> };
  command: {
    transform: (
      fn: (editor: {
        add: (command: {
          name: string;
          description?: string;
          execute: (input: { sessionID: string; prompt: Prompt; delivery: Delivery }) => Promise<void>;
        }) => void;
      }) => void,
    ) => Promise<unknown>;
  };
};

export default {
  id: "ai-extension-collection.coding-guides",
  async setup(ctx: Context) {
    const skills = loadSkills(join(ROOT, "skills"));
    await ctx.skill.transform((editor) => {
      for (const skill of skills) if (!editor.get(skill.id)) editor.add(skill);
    });

    await ctx.command.transform((editor) => {
      for (const skill of skills.filter((s) => COMMANDS.includes(s.id))) {
        editor.add({
          name: skill.id,
          description: skill.description,
          async execute({ sessionID, prompt, delivery }) {
            await ctx.session.prompt({
              ...prompt,
              text: prompt.text.trim() === "" ? `Run the ${skill.id} skill.` : prompt.text,
              skills: [...(prompt.skills ?? []), { id: skill.id }],
              sessionID,
              delivery,
            });
          },
        });
      }
    });

    // A session's parent never changes, so look it up once. A failed lookup
    // counts as a main session for this call and is retried on the next one:
    // a throwing hook would fail the whole session.
    const subagent = new Map<string, Promise<boolean>>();
    const isSubagent = (sessionID: string) => {
      if (!subagent.has(sessionID)) {
        const lookup = ctx.session.get({ sessionID }).then(
          (s) => s.parentID !== undefined,
          () => {
            subagent.delete(sessionID);
            return false;
          },
        );
        subagent.set(sessionID, lookup);
      }
      return subagent.get(sessionID)!;
    };

    // A new prompt marks its session: the first model call after it checks the
    // previous reply, and every call in that turn gets the findings. OpenCode
    // stores the metadata on the user message, which marks it as a real prompt.
    const checkNext = new Set<string>();
    const findings = new Map<string, string[]>();
    await ctx.session.hook("prompt", (event) => {
      event.metadata = { ...event.metadata, [PROMPT_MARKER]: true };
      checkNext.add(event.sessionID);
    });

    // Runs before every model call and changes only that call, not the history.
    // A skipped agent's call adds nothing and leaves the style check for the
    // session's next call.
    await ctx.session.hook("context", async (event) => {
      if (SKIPPED_AGENTS.includes(event.agent)) return;
      const sub = await isSubagent(event.sessionID);
      if (checkNext.delete(event.sessionID) && !sub) {
        findings.set(event.sessionID, await checkStyle(previousReply(event.messages)));
      }
      let text = guides(sub);
      const found = findings.get(event.sessionID) ?? [];
      if (found.length > 0) {
        text +=
          "\n\nYour previous reply broke the plain-technical-English rules above. Apply them in this reply. Problems found:\n" +
          found.map((line) => `- ${line}`).join("\n");
      }
      if (text !== "") event.system.push({ type: "text", text });
    });

    // Throwing rejects the call; the model sees the reason and retries.
    await ctx.tool.hook("execute.before", async (event) => {
      const reason = await checkTool(event.tool, event.input);
      if (reason) throw new Error(reason);
    });
  },
} satisfies Plugin.Plugin;
