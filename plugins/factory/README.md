# factory

Delivery commands, from writing code to merging it, for **Claude Code, pi, and
OpenCode**: commands that build, improve, and review the work, token-cheap Git
commands that branch, open the PR, and merge it, and a README skill. Every
command is `/factory:<name>` in every harness.

## Delivery commands

| Command | Behaviour |
|---|---|
| `/factory:auto-deliver` | Hands the rest of the feature in the conversation to the agent, which stops only for critical issues. It runs the delivery engine, with the conversation as the task source and no todo list. |
| `/factory:auto-improve` | Improves the current branch unattended: one subagent reviews, a fresh subagent fixes each finding test-first, complex findings can be planned and landed by subagents, and a second review checks the fixes, all tracked in `TODO.md`. |
| `/factory:review-branch` | Reviews the current branch against its base, uncommitted and untracked work included, with the same reviewers as `review-pr`, and prints the findings. Then offers to fix the chosen ones through the delivery engine, each fix starting from a failing test for the finding's scenario. |
| `/factory:review-pr` | Reviews a GitHub pull request with reviewer subagents in a separate worktree and prints the review (summary plus inline comments) without posting it. An exhaustive mode runs three independent teams. |

These are prompt commands: `commands/<name>.md` holds the instructions, and
the session model carries them out; no script backs them. Claude Code reads
the file as a command; the pi adapter registers the same name and sends the
file's body as the user's message, with `${CLAUDE_PLUGIN_ROOT}` and
`$ARGUMENTS` filled in. `auto-deliver` is the entry point to
`references/delivery-engine.md`: questions qualified and asked once, a
baseline, specialist implementers, a review per task, and plans for complex
tasks. The entry point only says where its tasks come from and how it records
them. `review-pr` and `review-branch` are likewise two
entry points to `references/review-engine.md`: the mode, the reviewers, and
merging and verifying their findings. Each says which change to review, what
it claims to do, and how to print the result; `review-branch` then becomes an
entry point to the delivery engine for the fixes.

**In pi**, these commands launch subagents, which pi gets from the
[`pi-subagents`](https://github.com/nicobailon/pi-subagents) extension. Install
it, or they run everything in one context and lose their independent
reviewers and checkers.

## Skills

| Skill | Behaviour |
|---|---|
| `/factory:generate-readme` | Creates or updates the root `README.md` and `DEVELOPMENT.md`. The README is a short, quick-glance page for users: name, one-sentence description, a screenshot or logo, what you can do with the project, install steps (or add-to-project steps and a happy-path example for a library), a link to `DEVELOPMENT.md`, and a one-line license footer. Detailed reference moves to `docs/`. `DEVELOPMENT.md` holds the toolchain, local runs, tasks, builds, and releases. It never commits. |

The skill is plain instructions (`skills/generate-readme/SKILL.md`), shared by
Claude Code, pi, and OpenCode. In pi it is `/skill:generate-readme`, and in
OpenCode `@generate-readme`.

## Git commands

Backed by bash scripts. The scripts do the work; the model only writes the
prose a script can't: branch names, commit messages, and pull request
descriptions. An expensive model is used only when a PR description is
genuinely hard to write.

| Command | Arguments | Behaviour |
|---|---|---|
| `/factory:new-branch` | `[branch name]` | On `main`/`master`/the default branch, creates and checks out a feature branch; otherwise leaves the current branch unchanged. |
| `/factory:open-pr` | `[branch name] [target <base branch>]` | branch → verify → commit → push → open (or reuse) PR → wait for CI; stops at green (`READY`). Never merges. The PR targets the default branch unless `target <branch>` names another branch on `origin` (`against`, `into`, `base`, and `target=<branch>` work too). On a feature branch, any other argument is an error rather than silently ignored. |
| `/factory:ship` | `[branch name] [tag=<semver> \| no tag] [deleteRemote=true]` | The same flow, then squash-merge → sync main → cleanup → offer a release tag (never tags by default). |

`open-pr` then `ship` is the review-first path: `open-pr` gets the PR green, and
a later `ship` finds it open with a clean tree (`need=none`). It skips verify,
reuses the PR, and merges with the subject saved in the PR, so no text has to
be written the second time.

**Requirements:** `git`, the GitHub CLI (`gh`), and `jq`.

## One core, three adapters

```text
scripts/*.sh             core, shared: all Git and GitHub behaviour, the output
                         lines, and the `--- write` rules for every text
agents/pr-writer.md      shared prompt for complex PRs
commands/*.md            Claude Code adapter for the Git commands, and the
                         shared prompt commands (+ .claude-plugin/plugin.json)
pi/index.ts              pi adapter for both (loaded through the repo's package.json)
opencode/index.ts        OpenCode adapter for both, on pi's flow in pi/flow.ts
                         (loaded through this directory's package.json)
```

- **Behaviour lives in the core.** A flow change goes into the scripts, so every
  harness gets it. An adapter only runs the scripts, has a model write the
  texts the `--- write` block lists, asks the user about a tag, and re-runs on
  `WAITING`. It never makes Git decisions.
- **The output lines are the interface** (see [Output](#output)). Changing one
  is a breaking change: update the script tests and every adapter.
- **Writing rules are printed, not copied.** `prepare` and `new-branch.sh` print
  a `--- write` block with one `<key>: <rule>` line per text they need
  (`branch`, `title`, `subject`, `body`, `message`). Each adapter hands it to its
  model unchanged, so the rules live only in `factory_write_rules`.

## Use it in pi

Install the repository as a pi package (its root `package.json` lists the pi
adapters):

```sh
pi install git:github.com/andresbott/ai-extension-collection
```

The same `/factory:new-branch`, `/factory:open-pr`, and `/factory:ship`
commands appear, with the same arguments. The pi adapter runs the flow in
TypeScript, so no model decides how to run it:

- **Texts** come from one nested model call without tools, given the script's
  output. For complex changes, a one-shot `pi --print` process runs the shared
  `pr-writer.md` prompt with read-only tools and saves the draft. If it saves
  none, the cheap writer takes over.
- **Two models, as in Claude Code** (haiku for the command, sonnet for
  `pr-writer`), with no setup:
  - **Simple texts** (branch names, commit messages, small PR texts, the failure
    diagnosis) use a cheap model: Haiku, or else a GPT mini or a Flash model.
    factory picks the newest one you can reach, preferring your session's
    provider (for example `github-copilot/claude-haiku-4.5`). It falls back to
    the session's model only when none is available. The widget shows which
    model wrote the texts.
  - **Complex PR titles and bodies** (the `pr-writer` expert) use your session's
    model, the stronger one you chose. If it saves no draft, for example after a
    failure or a refusal, the cheap writer takes over.

  `FACTORY_CHEAP_MODEL` and `FACTORY_EXPERT_MODEL` (`provider/id` or a bare id)
  are optional overrides for either role.
- **Your chat stays clean.** Progress lines show in a widget while the command
  runs; only the final report is added to the session, so you can ask the model
  about a failure afterwards.
- **The tag question** is a pi selector, with "No tag" first. So is the
  [GitHub account](#github-account) question.
- **No 10-minute cap.** `FACTORY_CMD_RUN_BUDGET` defaults to 3600 seconds, so
  `WAITING` rounds are rare; up to 5 are still resumed automatically.
- `FACTORY_PI_BIN` overrides the `pi` binary the expert writer runs.
- `FACTORY_EXPERT_TIMEOUT` limits how long the expert writer may run, in
  seconds (default 900). When it runs out, the expert writer is stopped. A
  draft it saved before then is still used; without one, the cheap writer
  takes over.

## Use it in OpenCode

Install the plugin from its directory in this repository:

```sh
opencode plugin add 'github:andresbott/ai-extension-collection#main::path:plugins/factory'
```

It adds every `/factory:<name>` command, the `@generate-readme` skill, and a
hidden `pr-writer` subagent. The prompt commands send their command file to the
session, as in pi. The Git commands run pi's flow, with these differences:

- **Texts** come from a cheap model, picked as in pi. For complex changes,
  `pr-writer` runs in a session of its own on your session's model and saves
  the draft. If it saves none, the cheap writer takes over. With no cheap
  model and no session model, factory calls `generate.text` without a model;
  pi stops with `no model available` instead.
- **The tag and [GitHub account](#github-account) questions** are forms. A
  form left unanswered for 30 minutes counts as no answer.
- **The report** joins the session without starting a model turn. There is no
  progress widget.
- `FACTORY_CHEAP_MODEL` and `FACTORY_EXPERT_MODEL` work as in pi. An unknown
  `FACTORY_CHEAP_MODEL` stops the run with
  `FACTORY_CHEAP_MODEL=<spec> is not an available model` once a text is
  needed, as in pi. An unknown `FACTORY_EXPERT_MODEL` stops it the same way
  when `pr-writer` is needed. If OpenCode cannot list its models, `pr-writer`
  does not run, with no error, and the cheap writer takes over. In pi, factory
  passes `FACTORY_EXPERT_MODEL` to `pi --model` unchecked; if pi saves no
  draft, the cheap writer takes over.
- `FACTORY_EXPERT_TIMEOUT` is the same variable as in pi: seconds, default 900,
  fractions allowed. When it runs out, `pr-writer` is interrupted. A draft it
  saved before then is still used; without one, the cheap writer takes over.
- `FACTORY_CMD_RUN_BUDGET` defaults to 3600 seconds, as in pi.

## How new-branch stays cheap

```text
/factory:new-branch  →  !`new-branch.sh`  →  (only if needed) new-branch.sh --create
```

- **`!` preprocessing** runs `scripts/new-branch.sh` before the model sees the
  prompt, so there's no exploratory tool call.
- **Zero-tool paths.** Already on a feature branch, given a valid explicit
  name, or given nothing on a clean tree (it picks a random, unused
  `work/<adjective>-<noun>`; changes to todo files such as `TODO.md` or
  `.todo.json` count as clean): the script finishes during preprocessing and
  prints a result line (`success: ...` or `error: ...`) followed by one `DONE`
  line.
- **One tool call otherwise.** The script prints `NEED_NAME` and at most 25
  lines of `git status --short`. The model proposes 3 names and calls `--create`
  once. If the args ask for a random name (`/factory:new-branch use a random
  name`), the model calls `--random` instead and the changes are ignored; in pi,
  where the model only writes names, the naming rule has it return the random
  name the script supplies.
- **No retry rounds.** If every candidate is taken, the script tries `-2`…`-9`
  suffixes on the first valid one.

## How ship stays cheap

```text
/factory:ship  →  !`ship.sh prepare`  →  [pr-writer agent]  →  ship.sh run (foreground, resumable)
```

1. **`prepare`** (preprocessing, no mutation) checks the guards and `gh` auth
   for the origin's host only (SSH aliases resolved), so a stale login on an
   unrelated host does not block the ship. Then it picks the
   [GitHub account](#github-account), the only step that may ask you something,
   so the question comes within seconds. It sizes the change against the default branch, and prints a `SHIP` line:
   `need=pr|message|none` says what text is missing, and `writer=cheap|expert`
   says who writes it. A `--- write` block lists each text to write, with its
   rule. For the cheap writer it appends status, commits,
   diffstat, and a patch truncated to 200 lines. Nothing to ship prints `DONE`.
2. **Writing the text:**
   - `writer=cheap`: haiku writes the prose title, the Conventional subject,
     the body, or the message from that context.
   - `writer=expert`: haiku launches the `pr-writer` agent (**`model: sonnet`**).
     It reads the repository itself and saves the draft with `ship.sh draft`, so
     haiku never re-types the body. It sets `omitClaudeMd: true`, so it starts
     without your CLAUDE.md files (its prompt holds every rule it needs;
     Claude Code v2.1.271 or later, older versions ignore the field). If its
     report has no `DRAFTED` line, haiku starts it once more, then stops.
   - An already-open PR only needs a commit message; a clean tree needs nothing.
3. **`run`** is a normal foreground tool call. It chains the helpers and blocks
   inside the script on `gh pr checks --watch`, so the model doesn't poll in a
   loop and reads the output only once, when the call returns. When `prepare`
   said a PR is needed and no title and body were passed or saved, `run` stops
   before verify, so nothing is pushed without a PR text.

## GitHub account

With several `gh` accounts logged in on one host, `gh` uses the active one for
every repo, and a repo only another account can push to fails. factory picks the
account per clone instead, and never changes `gh`'s global active account: every
`gh` call of a run gets that account's token (`GH_TOKEN`, or
`GH_ENTERPRISE_TOKEN` for GitHub Enterprise Server).

`prepare` does this first (`scripts/factory-account.sh`). The first single
answer wins:

1. **A token variable you set** (`GH_TOKEN`, `GITHUB_TOKEN`, or the enterprise
   pair), for example from direnv. gh uses it; nothing is saved.
2. **The saved choice** in `.git/factory.json`, while that login can still push.
   This is the usual case after the first run: one API call, about half a second.
3. **The only login** on the origin's host. No check, nothing saved.
4. **The login the remote's SSH key belongs to.** factory runs `ssh -T` with
   the same host alias and ssh command as git (`GIT_SSH_COMMAND`,
   `core.sshCommand`), never prompting, and reads GitHub's "Hi <login>!".
5. **The one login that can push** to the repo (`gh api repos/<owner>/<repo>`,
   `permissions.push`). Push access, not read access: every account can read a
   public repo, and `ship` needs write access to merge.

With several logins that can push, `prepare` prints `NEED_ACCOUNT` and the
command asks you once (AskUserQuestion in Claude Code, a selector in pi, a form
in OpenCode). Your
pick is checked and saved with `ship.sh account <login>`, and `prepare` runs
again. With no login that can push, `prepare` stops and lists the accounts it
tried. Only a read-only answer or a 404 counts as "cannot push". When GitHub
refuses the check itself (an org IP allow list, a token not authorized for SAML
SSO, an expired token, a rate limit), the stop shows GitHub's reason for that
account instead. A `gh` too old to list its accounts (`gh auth status --json`), or an
origin without a GitHub host, keeps `gh`'s active account, as before.

The choice lives in `.git/factory.json`, in the clone's common git directory,
so every worktree shares it, git never tracks it, and no `.gitignore` entry is
needed. A fresh clone works it out again. It is plain JSON (read and written
with `jq`); its `$comment` points back here. Edit `account` to change it, or
delete the file to have factory work it out again. It holds only the login,
never a token:

```json
{
  "$comment": "Written by factory (…/plugins/factory#github-account): …",
  "version": 1,
  "host": "github.com",
  "repo": "owner/repo",
  "account": "login",
  "source": "ssh",
  "saved_at": "2026-10-26T12:00:00Z"
}
```

`source` is how it was found: `ssh`, `access` (the only one that can push), or
`asked`. `run` and its resumes reuse the saved account and never ask; without
one they stop with `STOPPED stage=account state=ask`.

## Foreground runs and slow CI

The command never uses `run_in_background`, so the session waits until the run
finishes; you can still interrupt it. Claude Code caps a foreground Bash call at
10 minutes, so `run` stays within a budget of `FACTORY_CMD_RUN_BUDGET` seconds
(default 540). The CI wait gets whatever time is left, and at least
`FACTORY_CMD_CI_MIN` seconds (default 30).

A new PR has no checks until GitHub registers them (a `pull_request` workflow
only starts once the PR exists), so the CI wait keeps asking for
`FACTORY_CHECKS_GRACE` seconds (default 60) before it treats the PR as having no
CI; a repo without CI pays that wait once per ship. A check that registers
after the wait has ended shows up as pending at merge time, and `run` then waits
again, up to 3 rounds.

`gh pr checks` exits with the same code for a red check as for a dropped
connection, so when a watch ends with an error the CI wait reads each check's
state before it decides. It stops for a red check, is green when every check
has passed, and watches again when checks are still running. It retries up to
`FACTORY_CHECKS_RETRIES` times (default 3), `FACTORY_CHECKS_RETRY_INTERVAL`
seconds apart (default 10), and then stops with `state=error` and the last `gh`
error. That stop has no `--- failure` block, and a re-run resumes.

If CI is still running when the budget runs out, `run` exits with
`WAITING stage=wait-ci pr=#N ...`. The command then runs `ship.sh run` again
with the same `--tag` and `--delete-remote` flags, up to 5 more times. A re-run
resumes where the last one stopped:

- A clean `HEAD` that is already on its upstream skips verify and commit,
  because it was verified before it was pushed.
- The push is a no-op, and the open PR is reused.
- The merge subject comes from `--subject`, the one saved in the PR body, or a
  Conventional PR title.

Each extra round is one short tool call.

## Release tag prompt

`ship` never creates a tag unless you explicitly choose one.

- With `tag=<semver>` in the arguments, it tags straight away through `make tag`,
without asking. The version is passed as both `version=<v>` and `VERSION=<v>`,
so the target can read either spelling.
- With `no tag` (in any wording), it doesn't ask; the result shows `tag=declined`.
- Otherwise, if the repo has a `make tag` target, `run` only *recommends*. It
  ends with `tag=ask tag_recommended=<v> tag_options=<recommended>,<others>
  latest=<v>`. The recommendation comes from the merge subject: `feat` is a
  minor bump, `!` is a major one (a minor one before 1.0), anything else is a
  patch.
- The command then asks once with `AskUserQuestion` (a selector in pi, a form
  in OpenCode). **"No tag" is the first
  option**, followed by each option, with the recommended one marked
  "(suggested)". Only an explicitly chosen or typed version runs
  `ship.sh tag <v>`, from the primary worktree. Any other answer, or none,
  means no tag.
- Repos without a `make tag` target are never asked (`tag=none`).

## Progress and failures

- **Progress:** `run` prints a `ship: started; live output: tail -f <log>` line,
  then `ship: [n] <stage> ...` and `ship: [n] <stage> -> <state>` for each
  stage. `tail -f` the log for full live output, including the CI watch.
- **Every outcome says what happened.** `ship.sh` and `new-branch.sh` print a
  result line for people right before each outcome line: `success: ...`,
  `warning: ...` (CI still running, or merged but sync/cleanup/tag
  incomplete), or `error: failed to <step>: <why>`. Every command shows it
  first.
- **The reason is never empty.** When a helper dies without a report (a `gh`
  or `git` error under `set -e`), the report is the last error it logged.
- **Failures come back into the session.** When verification or CI fails,
  `run` prints a `--- failure` block just before the result and outcome lines.
  For verify, it holds the last 60 lines of its output. For CI, it holds the
  failed check names and the last 60 lines of up to 2 failed runs'
  `gh run view --log-failed`, with timestamps stripped. The command quotes the
  block and names the likely cause without trying a fix, so you can ask the
  session to fix it and ship again (the existing PR is reused). The number of
  lines is set by `FACTORY_CMD_FAIL_LINES`.

A change is **complex** when it touches more than 10 files, more than 400
lines, or more than 3 top-level directories. You can override these limits
with `FACTORY_CMD_COMPLEX_FILES`, `FACTORY_CMD_COMPLEX_LINES`, and
`FACTORY_CMD_COMPLEX_DIRS`. `FACTORY_CMD_PATCH_LINES` sets the size of the
cheap writer's patch.

## Titles and subjects

A PR title is **plain prose** (`Add a discovery view for albums`). The squash
subject is a separate **Conventional Commit** line
(`feat(webui): add discovery view`). The writer (haiku, or the Sonnet
`pr-writer`) produces both in one pass, so it costs about one extra output line.

- **Saved in the PR.** `run` adds `<!-- factory-subject: <subject> -->` to the
  PR body. A later `ship`, in any session, reads it back without a model.
- **Uses.** The subject is the commit message by default, the squash subject
  (`<subject> (#N)`), and the signal for the tag bump.
- **Where the merge subject comes from**, in order: `--subject`, then the
  subject saved in the PR body, then a PR title that is already Conventional.
- **Fallback for PRs without one** (opened by hand, or before this change) that
  have a prose title: `prepare` reports `need=subject` with a `pr_title:` line,
  and haiku reshapes that one line. If `run` still has no subject, it stops
  with `state=needs-subject` *before* waiting on CI.
- **Validation.** An invalid `--subject` fails before any mutation. `open-pr`
  never asks for a subject for an existing PR, since it doesn't merge.

## Output

```text
DONE state=created|unchanged|nothing|failed ...        # nothing left for the model
NEED_ACCOUNT host=<h> repo=<o/r> accounts=<a,b> ...     # prepare: ask, then `ship.sh account <login>`
DONE state=saved account=<login> host=<h> repo=<o/r>    # ship.sh account: the pick is saved
SHIP ... need=... writer=... / NEED_NAME ...            # prepare / new-branch: context follows
--- write                                               # then `<key>: <rule>` per text to write
ship: [n] <stage> ... / -> <state>                      # progress, one pair per stage
--- failure: verify|wait-ci ...                         # only on those failures
success: ... / warning: ... / error: ...                # result line, right before each outcome line
SHIPPED pr=#N url=... sync=synced cleanup=clean ... tag=ask|declined|none|tagged ... log=<file>
READY pr=#N url=... base=<branch> ci=green|none log=<file>  # open-pr: PR open, CI green, not merged
TAGGED version=<v> latest=<v> log=<file>                # after an explicitly chosen tag
PARTIAL ...                                             # merged, but sync/cleanup/tag incomplete
WAITING stage=wait-ci pr=#N url=... log=<file>          # CI still running; re-run to resume
STOPPED stage=<stage> state=<state> report=<why> log=<file>
```

The full helper output goes to the log file, not into the model's context.

## Safety

`scripts/factory-*.sh` are self-contained guarded helpers, each with its own
test. Every guard applies:

- `main`, `master`, and the resolved default branch are protected; detached
  HEAD and an unresolvable `origin` default are refused. Every mutating helper
  re-checks the guard right before it acts.
- Verification (Make `verify`, then `test`/`lint`/`vet`/`check`, npm scripts,
  Go checks, or Maven `verify` via `./mvnw` or `mvn`) must pass or skip before
  anything is committed.
- The merge needs a valid Conventional Commit subject, a matching PR head, and
  checks that are green or explicitly absent.
- Sync fast-forwards only and refuses a dirty primary worktree. Cleanup
  deletes the remote branch only with `deleteRemote=true`, then, back on the
  default branch, prunes every local branch whose upstream is gone (`git fetch
  -p`, then `git branch -D` on each `[gone]` branch, never a protected one or
  one checked out in a worktree). A local branch whose remote still exists is
  kept.
  Tagging happens only with an explicit `tag=<semver>` or an explicit answer to
  the tag question.
- **Merged-PR guard:** new work on a branch whose PR is already merged is never
  skipped past. `prepare` refuses a dirty tree, and `run` stops unless `HEAD` is
  exactly the merged PR's head commit.

`ship` stages everything (`git add -A`), including unrelated changes in the
working tree. Check `git status` first.

## Tests

```sh
bash plugins/factory/scripts/run-tests.sh
node --test plugins/factory/pi/*.test.ts
node --test plugins/factory/opencode/*.test.ts
```

The first runs `new-branch.test.sh`, `ship.test.sh` (a local bare remote plus a
fake `gh`, end to end), and the helper tests. The second runs the pi adapter's
parser and flow tests, plus end-to-end runs of the pi commands against the real
scripts with a fake model and the same fake `gh` (`scripts/testdata/fake-gh`).
The third runs the OpenCode commands the same way, against a fake OpenCode
context (`npm run test:opencode` runs every plugin's OpenCode tests).
`npm test` from the repository root runs all three.
