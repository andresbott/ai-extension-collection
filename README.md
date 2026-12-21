# ai-extension-collection

A [Claude Code plugin marketplace](https://code.claude.com/docs/en/plugin-marketplaces)
and [pi package](https://pi.dev/packages) of reusable extensions.

## Available plugins

| Plugin | Type | Claude Code | pi | OpenCode | Description |
| --- | --- | :---: | :---: | :---: | --- |
| `architects` | Agents, OpenCode plugin | ✅ | ✅ | ✅ | Specialist agents for Go, Vue and TypeScript, OpenAPI, dependency layering, Ansible automation, and project setup validation. In pi they need [`pi-subagents`](https://github.com/nicobailon/pi-subagents). |
| `coding-guides` | Hooks, Rules, pi extension, OpenCode plugin | ✅ | ✅ | ✅ | Injects standing coding conventions into the session and its subagents (in Copilot CLI too, through always-on rules and subagent prompts), and enforces selected rules: one-line commit messages, and plain-English replies and subagent briefs (short sentences, active voice, no idioms). `/tldr` and `/explain` moved to `writing`. |
| `doc-authoring` | Skill, OpenCode plugin | ✅ | ✅ | ✅ | Helps create and maintain internal, agent-facing project documentation. |
| `factory` | Slash commands, Skill, Agent, pi extension, OpenCode plugin | ✅ | ✅ | ✅ | Delivery commands, from writing code to merging it. `/auto-deliver` hands the rest of the feature in the conversation to the agent, which stops only for critical issues. `/auto-improve` improves the current branch unattended: one subagent reviews, a fresh subagent fixes each finding test-first, complex findings can be planned and landed by subagents, and a second review checks the fixes, all tracked in `TODO.md`. `/review-pr` checks a GitHub pull request out into a separate worktree, has reviewer subagents picked for the areas it touches review it, verifies their findings, and prints a short summary plus inline comments on the diff, without posting them; its exhaustive mode runs three independent reviewer teams and keeps only what two of them found, or a confirmed blocker. `/review-branch` runs the same review engine on the current branch, uncommitted work included, and offers to fix the findings through the delivery engine, test-first from each finding's failing scenario. Token-cheap, script-backed Git commands for Claude Code (on haiku), pi, and OpenCode: `new-branch` leaves main, `open-pr` stops at green CI, `ship` merges and has an opt-in tag prompt; an expensive PR writer is used only for complex changes. `/generate-readme` writes a short, quick-glance README.md (header with image, what you can do with it, install or add-to-project steps, license footer) and a separate DEVELOPMENT.md. In pi, the commands that launch subagents (`auto-deliver`, `auto-improve`, `review-branch`, `review-pr`) need [`pi-subagents`](https://github.com/nicobailon/pi-subagents). |
| `go-idioms` | Skills, OpenCode plugin | ✅ | ✅ | ✅ | Effective Go and idiomatic Go guidance for writing, reviewing, and refactoring Go code. |
| `writing` | Skills, OpenCode plugin | ✅ | ✅ | ✅ | Writing commands. `/tldr` sums up the last answer, the work so far, or a topic in a few plain-language bullet points, without code names or jargon. `/human` rewrites or drafts text in Andrés's voice, short and direct, for Slack, email, Jira, or a status update, and returns it in a code block ready to copy. `/explain` gives a short numbered picture of how a path, package, or feature works: the flows that matter, each a few steps checked against the code, with similar calls grouped and setup left out. |
| `pi-clear` | pi extension | ❌ | ✅ | ❌ | `/clear` hides earlier conversation from the model while keeping the session. |
| `pi-clear-on-exit` | pi extension | ❌ | ✅ | ❌ | Clears the terminal and its scrollback when interactive pi exits. |
| `pi-context` | pi extension | ❌ | ✅ | ❌ | `/context` shows a Claude-Code-style breakdown of context usage: grid, categories, and per-item lists. |
| `pi-rename` | pi extension | ❌ | ✅ | ❌ | `/rename "title"` names the session verbatim; bare `/rename` has Sonnet (or the session model) generate a name. |
| `pi-render-mode` | pi extension (WIP) | ❌ | 🚧 | ❌ | Work in progress, not in the pi package yet: `ctrl+r` switches rendering between normal, verbose, and minimal. |
| `pi-startup-splash` | pi extension | ❌ | ✅ | ❌ | A startup splash with the model, cwd, context, skills, prompts, and extensions. |
| `pi-statusline` | pi extension | ❌ | ✅ | ❌ | A compact footer with model, cwd, git branch, context usage, and session cost. |
| `pi-summarize` | pi extension | ❌ | ✅ | ❌ | `/summarize` has Sonnet (or the session model) summarize the conversation into a chat card that is kept in the session but not sent to the model. |

## Add the marketplace

In Claude Code, run:

```text
/plugin marketplace add andresbott/ai-extension-collection
```

The marketplace identifier is `ai-extension-collection`.

## Install a plugin

After a plugin is published, install it with:

```text
/plugin install <plugin-name>@ai-extension-collection
```

## Use it in pi

Plugins with a pi adapter (`coding-guides`, `factory`), pi agents (`architects`),
skills (`doc-authoring`, `factory`, `go-idioms`, `writing`), and the pi-only `pi-*` plugins are also
a [pi package](https://pi.dev/packages), listed in the root `package.json`:

```sh
pi install git:github.com/andresbott/ai-extension-collection
```

The `architects` agents load through the
[`pi-subagents`](https://github.com/nicobailon/pi-subagents) extension. They set
no model, so they run on `subagents.defaultModel` or the parent session's model.
Pin one per agent with `subagents.agentOverrides.<Name>.model` in pi's
`settings.json`.

## Use it in OpenCode

The Claude Code plugins (`architects`, `coding-guides`, `doc-authoring`,
`factory`, `go-idioms`, `writing`) are also OpenCode plugins. Install each one from its
directory in this repository:

```sh
opencode plugin add 'github:andresbott/ai-extension-collection#main::path:plugins/coding-guides'
opencode plugin add 'github:andresbott/ai-extension-collection#main::path:plugins/doc-authoring'
opencode plugin add 'github:andresbott/ai-extension-collection#main::path:plugins/go-idioms'
opencode plugin add 'github:andresbott/ai-extension-collection#main::path:plugins/architects'
opencode plugin add 'github:andresbott/ai-extension-collection#main::path:plugins/factory'
opencode plugin add 'github:andresbott/ai-extension-collection#main::path:plugins/writing'
```

The `#main` branch makes OpenCode update the plugins on its own. In OpenCode:

- `coding-guides` adds the guides to the system prompt, blocks multi-line
  commit messages and badly written subagent briefs, and checks each reply.
  The hooks need `bash`, `jq`, and `python3`, as in Claude Code.
  `CODING_GUIDES_HOOK_TIMEOUT` sets each hook script's time limit in
  seconds (default 60); a script past the limit is stopped, and the call goes
  through with no check. So a command the check would block, such as a
  multi-line commit message, still runs when the check times out.
- `architects` adds its agents as subagents. They set no model, so they run
  on the session's model.
- `factory` adds the `/factory:<name>` commands and the `@generate-readme`
  skill. The git commands write short texts with a cheap model, ask questions
  in a form, and write complex PR texts with the hidden `pr-writer` subagent
  on the session's model. `FACTORY_CHEAP_MODEL` and `FACTORY_EXPERT_MODEL`
  (`provider/id`) override either model.
- `writing` adds `/tldr`, `/human`, and `/explain` as commands; the skills
  also work as `@tldr`, `@human`, and `@explain`.

## Development

See [DEVELOPMENT.md](DEVELOPMENT.md) for instructions on adding plugins, testing
changes locally, and updating versions.
