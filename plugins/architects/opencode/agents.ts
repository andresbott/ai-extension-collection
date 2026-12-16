// Reads a plugin's Claude Code agent files (agents/*.md) into OpenCode
// subagents. An OpenCode git install copies only the plugin directory, so each
// plugin that ships agents carries this file; keep the copies identical
// (index.test.ts checks it).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** One agent as read from its Claude Code file. */
export type AgentFile = {
  id: string;
  name: string;
  description?: string;
  system: string;
  /** Permission rules for the Claude tools the file leaves out. */
  denied: { action: string; resource: string; effect: "deny" }[];
};

/** The parts of OpenCode's agent editor this file uses. */
export type AgentEditor = {
  get: (id: string) => unknown;
  update: (
    id: string,
    fn: (agent: {
      name: string;
      description?: string;
      system?: string;
      mode: string;
      hidden: boolean;
      permissions: { action: string; resource: string; effect: string }[];
    }) => void,
  ) => void;
};

/** Claude tools → the OpenCode permission action that covers them. */
const TOOL_ACTIONS: [claude: string[], action: string][] = [
  [["Edit", "Write", "MultiEdit", "NotebookEdit"], "edit"],
  [["Bash"], "shell"],
];

/** Splits `---` frontmatter of flat `key: value` lines from the body. */
function parse(markdown: string): { data: Record<string, string>; content: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(markdown);
  if (!match) return { data: {}, content: markdown };
  const data: Record<string, string> = {};
  for (const line of match[1].split(/\r?\n/)) {
    const pair = /^([\w-]+):\s*(.*)$/.exec(line);
    if (pair) data[pair[1]] = pair[2].trim().replace(/^(["'])(.*)\1$/, "$2");
  }
  return { data, content: markdown.slice(match[0].length) };
}

/**
 * Every agents/*.md under `dir`. The id is the lower-case name. A `tools:`
 * list denies the actions whose tools it leaves out; no list allows all.
 * The Claude model alias is dropped, so the agent runs on the user's model.
 * A missing `dir` gives no agents, so a broken install loads.
 */
export function loadAgents(dir: string): AgentFile[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((file) => file.endsWith(".md"))
    .sort()
    .map((file) => {
      const { data, content } = parse(readFileSync(join(dir, file), "utf8"));
      const name = data.name ?? file.replace(/\.md$/, "");
      const tools = data.tools?.split(",").map((tool) => tool.trim());
      const denied = tools
        ? TOOL_ACTIONS.filter(([claude]) => !claude.some((tool) => tools.includes(tool))).map(([, action]) => ({
            action,
            resource: "*",
            effect: "deny" as const,
          }))
        : [];
      return {
        id: name.toLowerCase(),
        name,
        ...(data.description === undefined ? {} : { description: data.description }),
        system: content.trim(),
        denied,
      };
    });
}

/** Adds the agents as subagents; an agent the user already has under the same id wins. */
export function addAgents(editor: AgentEditor, agents: AgentFile[], options: { hidden?: boolean } = {}) {
  for (const file of agents) {
    if (editor.get(file.id)) continue;
    editor.update(file.id, (agent) => {
      agent.name = file.name;
      if (file.description !== undefined) agent.description = file.description;
      agent.system = file.system;
      agent.mode = "subagent";
      agent.hidden = options.hidden ?? false;
      agent.permissions.push(...file.denied);
    });
  }
}
