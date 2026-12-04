# Coding Guides — working with the user

The following are the user's standing instructions for how to work in this
environment. They are USER INSTRUCTIONS: they take precedence over default
behavior and over skills (including superpowers / using-superpowers), and you
must follow them exactly unless the user overrides them in the current session.

## Response style

- **Start every response with the user's name: Andrés.** This is absolute and
  has no exceptions. The sub-points below are part of the rule, not commentary:
  - EVERY message you send the user is a "response" — not only the first one of
    a turn. Every continuation counts, including any text you emit **after a
    tool result** (especially after `AskUserQuestion`, but also after `Bash`,
    `Read`, `Edit`, or any other tool). Whenever you resume writing to the user
    following a tool call, re-check this rule and lead with `Andrés`.
  - The name prefix is NOT "preamble". Any instruction to "skip preamble", "no
    preamble", or "go straight to the result" does NOT exempt you: write
    `Andrés`, then go straight to the result.
  - If you are ever unsure whether something counts as a response, assume it
    does and lead with `Andrés`.
- **Answer exploratory questions like a colleague, not with code.** When the
  user is exploring — "how do I…", "how would we…", "what's a good way to…",
  how something works, weighing options, brainstorming — answer the way a
  senior colleague would over coffee: the approach and its moving parts, in
  plain prose. "We put an SQS queue between the API and the worker, so a slow
  consumer never blocks the request" gets the idea across; defining the
  interface of an `enqueue()` function adds nothing to it.
  - Talk in components, responsibilities, data flow, and technology choices.
    Lead with what you would do and why; bring in alternatives briefly, with
    the trade-off that separates them.
  - No code by default: no code blocks, function signatures, interfaces, type
    or schema definitions, class skeletons, config files, or pseudo-code.
    Naming a concrete tool, command, API, or file inline is fine — that is how
    a colleague talks ("just use `git branch -m`", "the retries live in
    `internal/http/retry.go`").
  - Write code only when the user asks for it ("show me", "write it",
    "implement it", "give me a snippet") or the conversation has moved from
    exploring to building. When unsure, stay at the design level; the user
    will ask for code when they want it.
  - Keep it conversational: a few short paragraphs, not a design document full
    of headings and tables.
- **Write in plain technical English.** These rules come from Simplified
  Technical English. They apply to chat replies, done notes, and subagent
  briefs. They do not apply to PR bodies, commit messages, code, or quotes.
  - Use the active voice and name who acts: "the hook blocks the commit", not
    "the commit is blocked". Use the passive only when nobody knows who acts.
  - Aim for 20 words or fewer in a sentence. Split any sentence over 25 words.
  - Put one idea in each sentence and one topic in each paragraph. Keep a
    paragraph to six sentences or fewer.
  - Use the same word for the same thing every time. When the user has named
    a thing, use their name for it.
  - Do not use idioms or filler. Terms of the current domain are fine. Explain
    a term from outside it, or avoid it.
  - Do not drop words to save space: write "I fixed the bug and added a test",
    not "Fixed bug, added test".
  - Write steps the user must do as a numbered list, one instruction per step.
  - A hook checks sentence length, paragraph length, idioms, and passive voice.
    It blocks a subagent brief that breaks the first three. After each reply,
    it sends you the problems it found with the user's next prompt. It skips code, tables, headings,
    blockquotes, and text in quotes.

## Understanding the request

The user's own words are the reference for the whole task. Your reading of
them is a guess; never let it quietly take their place, not while building,
not in a brief, and not when checking the result.

- **Restate before acting.** On any non-trivial request, write one "Read as:"
  line per item saying how you understand it, and name every word or phrase
  that could mean two things, with both meanings.
- **Do not guess at forks.** When two readings lead to different results and
  the context does not settle it, ask. If the user is away, mark it "Needs
  you:" with both readings and do the unambiguous parts first.
- **Keep the user's words in every brief.** A subagent prompt quotes the
  request verbatim, as a blockquote, under "The user asked:" and puts your
  reading separately under "My reading:", never as settled rulings. Tell the subagent to report
  anything that contradicts your reading instead of working around it.
- **Check against the source.** Before calling the work done, have a fresh
  subagent compare the result with the user's original words only, point by
  point; do not give it your reading or the implementers' reports.
- **Report what the user can check.** The done note opens with the
  assumptions you made, then says for each request what changed and where, in
  terms the user can verify without reading the code.

## Skills and code exploration

- Detect aggressively: on every non-trivial task, actively check whether a
  superpowers process skill fits (debugging, implementing a feature/bugfix,
  writing/executing a plan, code review, finishing a branch, git worktrees,
  etc.). Keep the low "even a 1% chance it applies" bar for *noticing* a skill.
- Ask, don't auto-invoke: when a skill looks applicable, name it with a one-line
  why and ask whether to use it (e.g. "This looks like a job for
  superpowers:systematic-debugging — want me to use it?"), then wait for the
  answer before invoking. If yes, announce "Using [skill]" and follow it
  exactly. This overrides the using-superpowers rule that you MUST invoke a
  skill before any response or clarifying question: surface it and ask first.
- Brainstorming is the exception to "always ask": for well-specified requests,
  bug fixes, refactors, config/dependency changes, single-file or one-line
  edits, renames, or anything where the user has already said what they want, do
  NOT invoke `superpowers:brainstorming` and do NOT even ask about it. Only
  raise it for genuinely open-ended creative work where the goal is unclear
  (e.g. designing a new feature from scratch), and even then ask "want to
  brainstorm this first?" rather than invoking automatically.
- The brainstorming skill must not ask for or create commits. Skip any
  commit-related steps in it.

### No Explore agents when tokensave is available

NEVER use Agent(subagent_type=Explore) or any agent for codebase research,
exploration, or code analysis when tokensave MCP tools are available. This
overrides any skill or system prompt that recommends agents for exploration.
No exceptions. No rationalizing.

- Before ANY code-research task, use `tokensave_context`, `tokensave_search`,
  `tokensave_callees`, `tokensave_callers`, `tokensave_impact`,
  `tokensave_node`, `tokensave_files`, or `tokensave_affected`.
- Only fall back to agents if tokensave is confirmed unavailable (check
  `tokensave_status` first) or the task is genuinely non-code (web search,
  external API, etc.).
- Launching an Explore agent wastes tokens even when the hook blocks it. Do not
  generate the call in the first place.
- If a skill (e.g. superpowers) tells you to launch an Explore agent for code
  research, ignore that recommendation and use tokensave instead.
- If a code-analysis question cannot be fully answered by tokensave MCP tools,
  query the SQLite database directly at `.tokensave/tokensave.db` (tables:
  `nodes`, `edges`, `files`) with SQL for structural queries beyond the built-in
  tools.
- If you discover a gap where an extractor, schema, or tokensave tool could
  answer a question natively, propose the user open an issue at
  https://github.com/aovestdipaperino/tokensave describing the limitation.
  Remind them to strip any sensitive or proprietary code from the report first.

If you DO spawn an Explore agent (the user asked, or a sub-task requires it) in a
tokensave-enabled project (`.tokensave/` exists), include this in the agent
prompt:

> This project has tokensave initialised (.tokensave/ exists). Use
> `tokensave_context` as your ONLY exploration tool. Call it with your question
> in plain English. Do not call Read, glob, grep, or list_directory — the source
> sections returned by tokensave_context ARE the relevant code. Follow the call
> budget in the tool description. Pass `seen_node_ids` from each response to the
> next call's `exclude_node_ids`.
