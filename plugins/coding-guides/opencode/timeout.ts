/** Default for CODING_GUIDES_HOOK_TIMEOUT, in seconds. */
export const HOOK_TIMEOUT_SECONDS = 60;

/** The largest delay setTimeout accepts, in ms (2^31-1). */
const MAX_TIMEOUT_MS = 2_147_483_647;

/** A hook script's time limit from CODING_GUIDES_HOOK_TIMEOUT (seconds, fractions allowed), in whole ms. */
export function hookTimeoutMs(value: string | undefined): number {
  const seconds = Number(value?.trim() || NaN);
  const ms = (Number.isFinite(seconds) && seconds > 0 ? seconds : HOOK_TIMEOUT_SECONDS) * 1000;
  return Math.min(Math.ceil(ms), MAX_TIMEOUT_MS);
}
