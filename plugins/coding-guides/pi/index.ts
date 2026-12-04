// coding-guides for pi: the same standing guides and hard rules as the Claude
// Code hooks, from the same files. before_agent_start adds every guide in
// context/ to the system prompt every turn (Claude: the SessionStart hooks);
// tool_call runs each bash command through the shared PreToolUse script and
// blocks what it blocks (Claude: the PreToolUse hook). agent_end runs the
// reply through the shared style checker, and the next turn's prompt gets the
// findings (Claude: the Stop and UserPromptSubmit hooks).
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
/** The guides in reading order; one system-prompt section, so no per-hook size cap applies. */
const GUIDES = ["working-with-the-user.md", "tools-and-git.md", "pull-requests.md", "code-structure.md"].map((name) =>
  join(ROOT, "context", name),
);
export const PRE_TOOL_USE = join(ROOT, "hooks", "coding-guides-pre-tool-use.sh");
export const STYLE_CHECK = join(ROOT, "hooks", "style-check.py");
/** Rendered by pi as <coding-guides>…</coding-guides>; unchanged text is not re-sent. */
export const SECTION = "coding-guides";

export type Block = { block: true; reason: string };

/**
 * Run the shared PreToolUse script on a shell command, fed the payload Claude
 * Code sends. Exit 2 blocks with the script's stderr as the reason (without jq
 * the script blocks git commit calls with an install hint); anything else,
 * including a missing bash, allows.
 */
export function checkCommand(command: string): Block | undefined {
  const input = JSON.stringify({ tool_name: "Bash", tool_input: { command } });
  const run = spawnSync("bash", [PRE_TOOL_USE], { input, encoding: "utf8" });
  if (run.status !== 2) return undefined;
  return { block: true, reason: run.stderr.trim() };
}

/**
 * Run the shared style checker on a reply. Returns its findings, one per
 * line; empty when the reply is clean or python3 is missing.
 */
export function checkStyle(text: string): string[] {
  const run = spawnSync("python3", ["-I", STYLE_CHECK, "text"], { input: text, encoding: "utf8" });
  if (run.status !== 1) return [];
  return run.stdout.split("\n").filter((line) => line.trim() !== "");
}

/** The text the assistant wrote in one agent run. */
function assistantText(messages: unknown[]): string {
  const parts: string[] = [];
  for (const message of messages as { role?: string; content?: unknown }[]) {
    if (message?.role !== "assistant" || !Array.isArray(message.content)) continue;
    for (const block of message.content as { type?: string; text?: unknown }[]) {
      if (block?.type === "text" && typeof block.text === "string") parts.push(block.text);
    }
  }
  return parts.join("\n\n");
}

export default function codingGuides(pi: ExtensionAPI) {
  let styleFindings: string[] = [];

  pi.on("before_agent_start", (event) => {
    // Read each turn so edits apply without /reload; the files are small.
    let section = GUIDES.map((file) => readFileSync(file, "utf8")).join("\n");
    if (styleFindings.length > 0) {
      section +=
        "\n\nYour previous reply broke the plain-technical-English rules above. Apply them in this reply. Problems found:\n" +
        styleFindings.map((line) => `- ${line}`).join("\n");
      styleFindings = [];
    }
    event.systemPromptOptions.sections[SECTION] = section;
  });

  pi.on("agent_end", (event, ctx) => {
    styleFindings = checkStyle(assistantText(event.messages ?? []));
    if (styleFindings.length > 0 && ctx?.hasUI) {
      ctx.ui.notify(`Style check: ${styleFindings.length} issue(s) in the last reply; the agent gets them with your next prompt.`, "warning");
    }
  });

  pi.on("tool_call", (event) => {
    if (event.toolName !== "bash") return undefined;
    const command = (event.input as { command?: unknown }).command;
    return typeof command === "string" ? checkCommand(command) : undefined;
  });
}
