// Reads a plugin's Agent Skills (skills/<id>/SKILL.md) into OpenCode skill
// entries, the way OpenCode's own skill scan does. An OpenCode git install
// copies only the plugin directory, so each plugin carries this file; keep the
// copies identical (index.test.ts checks it).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** The shape of OpenCode's Skill.Info. */
export type SkillInfo = {
  id: string;
  name: string;
  description?: string;
  autoinvoke?: boolean;
  path: string;
  content: string;
};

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
 * Every skills/<id>/SKILL.md under `dir`, as OpenCode skill entries. A missing
 * `dir` or a folder without SKILL.md is skipped, so a broken install loads.
 */
export function loadSkills(dir: string): SkillInfo[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(dir, entry.name, "SKILL.md")))
    .map((entry) => {
      const path = join(dir, entry.name, "SKILL.md");
      const { data, content } = parse(readFileSync(path, "utf8"));
      return {
        id: entry.name,
        name: data.name ?? entry.name,
        ...(data.description === undefined ? {} : { description: data.description }),
        ...(data["disable-model-invocation"] === "true" ? { autoinvoke: false } : {}),
        path,
        content,
      };
    });
}
