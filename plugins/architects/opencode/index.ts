// architects for OpenCode: the same specialist agents as Claude Code, built at
// load time from the Claude agent files (agents/*.md), as subagents on the
// user's model.
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { Plugin } from "@opencode/plugin";

import { type AgentEditor, addAgents, loadAgents } from "./agents.ts";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

/** The part of OpenCode's plugin context this plugin uses. */
type Context = { agent: { transform: (fn: (editor: AgentEditor) => void) => Promise<unknown> } };

export default {
  id: "ai-extension-collection.architects",
  async setup(ctx: Context) {
    const agents = loadAgents(join(ROOT, "agents"));
    await ctx.agent.transform((editor) => addAgents(editor, agents));
  },
} satisfies Plugin.Plugin;
