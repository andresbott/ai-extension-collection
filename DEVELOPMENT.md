# Development

## Add a plugin

1. Create `plugins/<plugin-name>/`.
2. Add `plugins/<plugin-name>/.claude-plugin/plugin.json` with the plugin's name,
   description, and semantic version.
3. Put its components in conventional directories such as `agents/`,
   `commands/`, `hooks/`, or `skills/`.
4. Register it in `.claude-plugin/marketplace.json`:

   ```json
   {
     "name": "my-plugin",
     "source": "./plugins/my-plugin",
     "description": "What the plugin provides"
   }
   ```

5. Increase the marketplace version and the changed plugin's version in the
   same commit.

## Add a pi adapter

A plugin can also work in pi. Keep both harnesses on one core:

- Shared behaviour (scripts, prompts, sounds, context files) stays in the
  plugin's own directories and never mentions a harness.
- Claude Code files keep their conventional places (`.claude-plugin/`,
  `commands/`, `agents/`, `hooks/`, `skills/`).
- The pi adapter goes in `plugins/<plugin-name>/pi/index.ts`. It stays thin and
  only binds the shared core to pi. Name its commands like Claude's
  (`<plugin>:<command>`).
- List the adapter in the root `package.json` under `pi.extensions`.
- Put its tests next to it as `pi/*.test.ts`. Node runs them directly
  (`npm run test:pi`).
- Type-check with `npm install` once, then `npm run typecheck`. The pi
  packages are devDependencies only for their types: pi installs git packages
  with `--omit=dev` and serves its own copies to extensions at runtime.

## Share skills with pi

Skills follow the [Agent Skills](https://agentskills.io/specification) standard,
which Claude Code and pi both implement, so one `SKILL.md` serves both:

- Keep the skill in `plugins/<plugin-name>/skills/<skill-name>/SKILL.md`, with
  `name` matching the directory and a description of at most 1024 characters.
- Do not name harness-specific tools or variables (`AskUserQuestion`,
  `${CLAUDE_PLUGIN_ROOT}`); reference bundled files by relative path.
- List the `skills/` directory in the root `package.json` under `pi.skills`. No
  pi twin is needed.

## Add pi agents

Claude Code and pi-subagents share the Markdown-plus-frontmatter shape but not
the fields, so a plugin's agents get a pi twin instead of a shared file:

- Claude Code agents stay in `plugins/<plugin-name>/agents/`.
- Each pi twin lives in `plugins/<plugin-name>/pi/agents/` with the same file
  name, the same `name`, and the same prompt body and headings.
- The pi frontmatter follows pi-subagents: no Claude model alias (`opus`,
  `sonnet`, `haiku`) — omit `model` to use the operator's model settings; pi tool
  names (`read, grep, find, ls, bash`) instead of Claude's (`Read, Grep, Glob,
  Bash`); `advertise: true` so the parent session sees the agent; a description
  of at most 512 bytes.
- List the directory in the root `package.json` under `pi.subagents.agents`.
- `pi/agents.test.ts` checks the pairing, names, headings, and pi frontmatter.
  Change both twins together.
## Add a pi-only plugin

An extension that exists only for pi (no Claude Code equivalent) still lives in
`plugins/<plugin-name>/`, named `pi-<name>`:

- Put the code and its `*.test.ts` files in `plugins/<plugin-name>/pi/`, with
  `pi/index.ts` as the entry point, and list it in the root `package.json` under
  `pi.extensions`.
- Add no `.claude-plugin/` directory. The root `package.json` version covers it,
  and the version policy treats a plugin with `pi/` but no manifest as pi-only.
- Do not register it in `.claude-plugin/marketplace.json`.

Load an adapter directly while iterating:

```sh
pi -e ./plugins/<plugin-name>/pi/index.ts
```

or the whole package with `pi -e .`. Use `/reload` after editing.

## Share code between pi extensions

Mechanism that several pi extensions need, with no domain knowledge (picking a
model, building a transcript, making a side call), goes in `libs/<name>/`, not
in one plugin that the others import from:

- Plugins import it by relative path
  (`../../../libs/pi-side-call/models.ts`). pi installs the whole repository,
  so the path resolves.
- A lib never imports from `plugins/`. It keeps zero runtime dependencies and
  reads pi objects through small structural types instead of importing pi's.
  The caller injects the policy, for example which model families to prefer.
- Put its tests next to it as `libs/<name>/*.test.ts`; `npm run test:pi` runs
  them.
- A lib is part of the pi package, so changing it bumps the root
  `package.json` version.
- Only pi adapters may import a lib. Claude Code installs each plugin
  directory on its own, so Claude-side files cannot reach `libs/`.

## Add an OpenCode adapter

A plugin can also be an OpenCode plugin. OpenCode installs it from git with
npm's `::path:` selector, which copies only the plugin directory. So the
adapter reaches the plugin's own files, but never `libs/` or another plugin:

- The adapter goes in `plugins/<plugin-name>/opencode/index.ts`. Like the pi
  adapter, it stays thin and binds the shared core (`context/`, `hooks/`,
  `skills/`) to OpenCode's V2 plugin API. It default-exports
  `{ id: "ai-extension-collection.<plugin-name>", setup }` and declares the
  small context types it uses, so it has no runtime dependencies. The export ends with
  `satisfies Plugin.Plugin`, from `import type { Plugin } from
  "@opencode/plugin"`: the root devDependency gives `npm run typecheck` the real
  API, and the type-only import is erased at load time.
- `plugins/<plugin-name>/package.json` makes the directory a package: `"type":
  "module"`, `"exports": { ".": "./opencode/index.ts" }`, and the same version
  as `.claude-plugin/plugin.json`. Bump both together; a test checks it.
- Register skills with `opencode/skills.ts`, and Claude agent files with
  `opencode/agents.ts`. Each is copied into every adapter that needs it, built
  from the Claude files at load time, so agents need no OpenCode twin. Keep the
  copies identical; tests check it.
- factory's OpenCode adapter reuses pi's harness-free `pi/flow.ts` and
  `pi/protocol.ts`, which sit in the same plugin directory. It repeats the
  cheap-model search in `opencode/models.ts`, because it cannot reach `libs/`.
- Put its tests next to it as `opencode/*.test.ts` (`npm run test:opencode`).
  `npm run typecheck` covers the adapters.
- Load local copies while iterating by listing the plugin directories under
  `plugins` in a project's `opencode.json`. Check them with
  `opencode api --server <url> GET /api/plugin` (or `/api/skill`,
  `/api/command`) against an `opencode serve` started in that project.

## Load coding guides in Copilot CLI

Copilot CLI runs the `coding-guides` SessionStart and SubagentStart hooks but
ignores the context they return. It loads the plugin's `rules/*.mdc` files
instead: each is marked `alwaysApply: true`, so Copilot treats it as a standing
instruction in every main session.

Copilot subagents do not get plugin rules. Instead, the PreToolUse hook
(`coding-guides-pre-tool-use.sh`) prepends the code-writing guides to each
subagent prompt, in a `<coding-guides>` block. It does this only when
`COPILOT_PLUGIN_ROOT` is set, because Claude Code subagents already get the
guides from SubagentStart. It skips the read-only `explore` and `research`
agents and `factory:pr-writer`. Copilot runs plugin hooks only in a trusted
folder, so test hooks from inside the repository.

- `context/*.md` stays the only source. Never edit `rules/` by hand.
- After changing a file in `context/`, regenerate the rules in the same commit:

  ```sh
  bash plugins/coding-guides/scripts/build-rules.sh
  ```

- `npm test` runs `build-rules.sh --check` and fails if `rules/` is out of date.
- Check a local copy with
  `COPILOT_PLUGIN_DIR_ONLY=true copilot --plugin-dir ./plugins/coding-guides`
  and ask the model which guide headings it has. Plugin rules do not appear in
  `copilot instruction list` or `/instructions`.

## Develop locally

Load a plugin directly while iterating:

```sh
claude --plugin-dir ./plugins/<plugin-name>
```

Use `/reload-plugins` after editing plugin files. To test the marketplace install
path instead, run:

```text
/plugin marketplace add .
/plugin install <plugin-name>@ai-extension-collection
```

A marketplace install uses Claude Code's plugin cache. Refresh the marketplace
and reload plugins after changing an installed plugin:

```text
/plugin marketplace update ai-extension-collection
/reload-plugins
```

## Run evals

A plugin can keep eval cases in `plugins/<plugin-name>/evals/<case>/`: a
`prompt.md` and its `graders/*.md`. `writing` has them for `/human`. Each run
starts real Claude sessions on your account, so it uses tokens:

```sh
claude plugin eval plugins/writing --tag human --runs 1 --ablation none --judge-model sonnet --no-publish
```

Use `--judge-model sonnet`: the default Haiku judge fails outputs that meet
their rubric. The judge sees only the output and the rubric, not the prompt, so
a rubric must state any source fact the output may repeat.

A prompt can start with a plugin command, such as `/writing:human`, to test a
skill with `disable-model-invocation: true`. Results go to `evals/results/`,
which git ignores.

## Version policy

Every commit must increase the version in `.claude-plugin/marketplace.json`.
Commits that change a Claude plugin must also increase that plugin's own manifest
version. Commits that change a pi adapter (`plugins/*/pi/`), a pi-only plugin, a shared
lib (`libs/`), or the root `package.json` must also increase the root
`package.json` version. Pull requests
enforce this policy through `.github/workflows/version-bump.yml`.
