// writing for OpenCode: registers the same skills as Claude Code, from the
// same SKILL.md files, and gives each one a slash command of the same name,
// because OpenCode lists skills under @, not /.
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { Plugin } from "@opencode/plugin";

import { loadSkills } from "./skills.ts";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

type Prompt = { text: string; skills?: readonly { id: string }[] };
type Delivery = "steer" | "queue";

/** The parts of OpenCode's plugin context this plugin uses. */
type Context = {
  session: { prompt: (input: Prompt & { sessionID: string; delivery: Delivery }) => Promise<unknown> };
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
  id: "ai-extension-collection.writing",
  async setup(ctx: Context) {
    const skills = loadSkills(join(ROOT, "skills"));
    await ctx.skill.transform((editor) => {
      for (const skill of skills) if (!editor.get(skill.id)) editor.add(skill);
    });

    await ctx.command.transform((editor) => {
      for (const skill of skills) {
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
  },
} satisfies Plugin.Plugin;
