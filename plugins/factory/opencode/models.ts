// Which model factory's cheap one-shot calls use in OpenCode, the same policy
// as pi's ../pi/models.ts. That file reads libs/, which an OpenCode git
// install of this directory cannot reach, so the search is repeated here.

/** The slice of an OpenCode model this module reads. */
export interface ModelRef {
  providerID: string;
  id: string;
}

/**
 * Cheap model families, most preferred first, matched against model ids. Haiku
 * mirrors the Claude Code command; the rest cover providers without it.
 */
const CHEAP_MODEL_PATTERNS: readonly RegExp[] = [/haiku/i, /^gpt-[\d.]+-mini$/i, /flash/i];

const newestFirst = (a: ModelRef, b: ModelRef) => b.id.localeCompare(a.id, undefined, { numeric: true });

/**
 * The cheap model to use, or undefined when none is available. Models from the
 * session's provider win (same subscription, auth known to work); then the
 * earliest matching family; then the newest version within it.
 */
export function pickCheapModel<M extends ModelRef>(available: readonly M[], sessionProvider?: string): M | undefined {
  const providers = sessionProvider ? [sessionProvider, undefined] : [undefined];
  for (const provider of providers) {
    const pool = provider ? available.filter((m) => m.providerID === provider) : available;
    for (const family of CHEAP_MODEL_PATTERNS) {
      const match = pool.filter((m) => family.test(m.id)).sort(newestFirst)[0];
      if (match) return match;
    }
  }
  return undefined;
}

/**
 * Resolves a `provider/id` or bare-id override against the available models;
 * undefined when it names no available model.
 */
export function findModel<M extends ModelRef>(available: readonly M[], spec: string): M | undefined {
  const slash = spec.indexOf("/");
  if (slash > 0) {
    const provider = spec.slice(0, slash);
    const id = spec.slice(slash + 1);
    return available.find((m) => m.providerID === provider && m.id === id);
  }
  return available.find((m) => m.id === spec);
}
