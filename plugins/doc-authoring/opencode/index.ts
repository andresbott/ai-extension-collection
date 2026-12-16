// doc-authoring for OpenCode: registers the same skills as Claude Code, from
// the same SKILL.md files.
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { Plugin } from "@opencode/plugin";

import { loadSkills } from "./skills.ts";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

/** The part of OpenCode's plugin context this plugin uses. */
type Context = {
  // `add` stays a method: OpenCode's Skill.Info has branded fields and loadSkills returns plain strings, so a property would need a cast.
  skill: { transform: (fn: (editor: { get: (id: string) => unknown; add(skill: unknown): void }) => void) => Promise<unknown> };
};

export default {
  id: "ai-extension-collection.doc-authoring",
  async setup(ctx: Context) {
    const skills = loadSkills(join(ROOT, "skills"));
    await ctx.skill.transform((editor) => {
      for (const skill of skills) if (!editor.get(skill.id)) editor.add(skill);
    });
  },
} satisfies Plugin.Plugin;
