// The factory flows for pi and OpenCode, harness-free: every side effect comes in through
// Deps, so the flows can be tested with fakes. The scripts decide; this code only
// runs them, asks a model for the texts they list, and asks the user which gh
// account to use and whether to tag.
import {
  NO_TAG,
  accountQuestion,
  failureBlock,
  firstLine,
  lastLine,
  parseFields,
  parseShipArgs,
  resultLine,
  tagQuestion,
  writeKeys,
  type Texts,
} from "./protocol.ts";

export type Script = "ship.sh" | "new-branch.sh";

export interface ScriptResult {
  code: number;
  out: string;
}

export interface Deps {
  /** Run a factory script in the repository. */
  script(name: Script, args: string[], opts?: { stdin?: string; env?: Record<string, string> }): Promise<ScriptResult>;
  /** Cheap model: write the texts `keys` asks for, from a script's output. */
  write(context: string, keys: string[]): Promise<Texts>;
  /** Expert model (the pr-writer prompt): save a PR draft; true when one was saved. */
  expert(base: string): Promise<boolean>;
  /** Ask the user to pick one option; undefined when there is no answer. */
  select(title: string, options: string[]): Promise<string | undefined>;
  /** Cheap model: one sentence naming the most likely cause of a failure. */
  diagnose(failure: string): Promise<string | undefined>;
  /** Show a progress note. */
  progress(note: string): void;
}

/** CI re-runs after a WAITING, as in the Claude command. */
export const MAX_RESUMES = 5;

// Raising the thresholds past any change makes prepare show the cheap writer's context.
const CHEAP_CONTEXT_ENV = {
  FACTORY_CMD_COMPLEX_FILES: "1000000000",
  FACTORY_CMD_COMPLEX_LINES: "1000000000",
  FACTORY_CMD_COMPLEX_DIRS: "1000000000",
};

const code = (text: string) => ["```text", text, "```"].join("\n");

/** The scripts' result lines on top, their outcome lines in a block, then notes. */
const render = (results: (string | undefined)[], outcomes: string[], notes: string[] = []) =>
  [...results.filter((r) => r !== undefined), code(outcomes.join("\n")), ...notes].join("\n\n");

/** A script output that ends the flow: its result line, then its outcome line. */
const outcome = (out: string) => render([resultLine(out)], [lastLine(out)]);

export async function newBranch(deps: Deps, args: string): Promise<string> {
  const pre = await deps.script("new-branch.sh", [args]);
  if (!pre.out.startsWith("NEED_NAME")) return outcome(pre.out);
  deps.progress("naming the branch");
  const { branch = [] } = await deps.write(pre.out, writeKeys(pre.out));
  const res = await deps.script("new-branch.sh", ["--create", ...branch]);
  return outcome(res.out);
}

export async function ship(deps: Deps, args: string, until: "ship" | "pr"): Promise<string> {
  const prepareArgs = until === "pr" ? ["prepare", "--for", "pr", args] : ["prepare", args];
  let pre = await deps.script("ship.sh", prepareArgs);
  if (pre.out.startsWith("NEED_ACCOUNT")) {
    const stop = await pickAccount(deps, firstLine(pre.out));
    if (stop) return stop;
    pre = await deps.script("ship.sh", prepareArgs);
  }
  if (!pre.out.startsWith("SHIP")) return outcome(pre.out);
  const fields = parseFields(firstLine(pre.out));
  const notes: string[] = [];

  if (fields.need === "pr" && fields.writer === "expert") {
    deps.progress("writing the PR description (expert model)");
    if (!(await deps.expert(fields.base))) {
      notes.push("The expert writer saved no draft, so the cheap writer wrote the PR text.");
      deps.progress("the expert saved no draft; using the cheap writer");
      pre = await deps.script("ship.sh", prepareArgs, { env: CHEAP_CONTEXT_ENV });
      if (!pre.out.startsWith("SHIP")) return outcome(pre.out);
    }
  }

  const keys = writeKeys(pre.out);
  if (keys.length > 0) deps.progress(`writing: ${keys.join(", ")}`);
  const texts = keys.length > 0 ? await deps.write(pre.out, keys) : {};

  const resume = until === "ship" ? resumeFlags(args) : [];
  const cmd = until === "pr" ? "open-pr" : "run";
  let res = await deps.script("ship.sh", [cmd, ...resume, ...textFlags(texts)], { stdin: texts.body });
  for (let i = 0; i < MAX_RESUMES && lastLine(res.out).startsWith("WAITING"); i++) {
    deps.progress("CI still running; resuming");
    res = await deps.script("ship.sh", [cmd, ...resume]);
  }

  const final = lastLine(res.out);
  const results = [resultLine(res.out)];
  const outcomes = [final];
  const failure = failureBlock(res.out);
  if (failure) outcomes.push(failure);
  if (until === "ship" && /(?:^|\s)tag=ask(?:\s|$)/.test(final)) {
    const tagged = await askTag(deps, final);
    if (tagged) {
      results.push(resultLine(tagged));
      outcomes.push(lastLine(tagged));
    } else notes.push(`${NO_TAG} created.`);
  }
  if (failure) {
    const cause = await deps.diagnose(failure);
    if (cause) notes.push(cause);
  }
  return render(results, outcomes, notes);
}

/** The `run` flags from the command args. Only these survive a resume. */
function resumeFlags(args: string): string[] {
  const opts = parseShipArgs(args);
  const flags: string[] = [];
  if (opts.tag) flags.push("--tag", opts.tag);
  else if (opts.noTag) flags.push("--no-tag");
  if (opts.deleteRemote) flags.push("--delete-remote");
  return flags;
}

/** One flag per written text; the body goes on stdin. */
function textFlags(texts: Texts): string[] {
  const flags: string[] = [];
  if (texts.branch?.length) flags.push("--branch", ...texts.branch);
  if (texts.title) flags.push("--title", texts.title);
  if (texts.subject) flags.push("--subject", texts.subject);
  if (texts.message) flags.push("--message", texts.message);
  if (texts.body) flags.push("--body-stdin");
  return flags;
}

/** Ask which gh account to use and save it. Returns a report when the flow must stop. */
async function pickAccount(deps: Deps, line: string): Promise<string | undefined> {
  const q = accountQuestion(parseFields(line));
  const choice = await deps.select(q.title, q.options);
  if (!choice || !q.options.includes(choice)) {
    return render(["error: no GitHub account chosen, so nothing was shipped"], [line]);
  }
  deps.progress(`using the ${choice} account`);
  const saved = await deps.script("ship.sh", ["account", choice]);
  return lastLine(saved.out).startsWith("DONE state=saved") ? undefined : outcome(saved.out);
}

/** Ask once; tag only an explicitly chosen version. Returns the tag output, if any. */
async function askTag(deps: Deps, final: string): Promise<string | undefined> {
  const q = tagQuestion(parseFields(final));
  const version = q.versionOf(await deps.select(q.title, q.options));
  if (!version) return undefined;
  const tagged = await deps.script("ship.sh", ["tag", version]);
  return tagged.out;
}
