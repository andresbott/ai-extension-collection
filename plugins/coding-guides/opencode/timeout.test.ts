import assert from "node:assert/strict";
import { test } from "node:test";

import { HOOK_TIMEOUT_SECONDS, hookTimeoutMs } from "./timeout.ts";

test("hookTimeoutMs reads CODING_GUIDES_HOOK_TIMEOUT seconds and falls back to 60 seconds", () => {
  assert.equal(HOOK_TIMEOUT_SECONDS, 60);
  assert.equal(hookTimeoutMs("120"), 120_000);
  assert.equal(hookTimeoutMs(" 0.05 "), 50);
  // spawn and setTimeout take whole milliseconds up to 2^31-1.
  assert.equal(hookTimeoutMs("0.0005"), 1);
  assert.equal(hookTimeoutMs("1.0005"), 1001);
  assert.equal(hookTimeoutMs("3000000"), 2_147_483_647);
  for (const value of [undefined, "", "  ", "abc", "0", "-1", "Infinity", "NaN"]) {
    assert.equal(hookTimeoutMs(value), 60_000, `fallback for ${JSON.stringify(value)}`);
  }
});
