#!/usr/bin/env bash
# Unit tests for style-check.py (the plain-technical-English checker) and its
# Stop / UserPromptSubmit hook wrapper. Plain bash, no test framework.
#
#   Run:  bash plugins/coding-guides/hooks/style-check.test.sh
#   Exit: 0 = all passed (or skipped), 1 = at least one failure.
set -uo pipefail

dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
checker="${dir}/style-check.py"
wrapper="${dir}/style-check.sh"

if ! command -v python3 >/dev/null 2>&1; then
  echo "SKIP  style-check tests (python3 not installed)"
  exit 0
fi

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
pass=0 fail=0

ok()  { printf 'PASS  %s\n' "$1"; pass=$((pass+1)); }
bad() { printf 'FAIL  %s\n        %s\n' "$1" "$2"; fail=$((fail+1)); }

# clean <desc> <text> [flags]: the checker finds nothing.
clean() {
  local out
  if out="$(python3 -I "$checker" text ${3:-} <<<"$2")"; then ok "$1"; else bad "$1" "unexpected findings: $out"; fi
}
# finds <desc> <substr> <text> [flags]: the checker reports a finding with substr.
finds() {
  local out status=0
  out="$(python3 -I "$checker" text ${4:-} <<<"$3")" || status=$?
  if [[ "$status" == 1 && "$out" == *"$2"* ]]; then ok "$1"; else bad "$1" "exit $status, output: $out"; fi
}

long="This sentence keeps going and going with many more words than any reader wants to hold in their head at one time, which is the point."
seven="One. Two. Three. Four. Five. Six. Seven."

# --- text mode ----------------------------------------------------------------
clean "short active sentences"       "The hook blocks the commit. I fixed the bug."
finds "sentence over 25 words"       "sentence has 26 words" "$long"
finds "paragraph over 6 sentences"   "paragraph has 7 sentences" "$seven"
clean "six sentences are fine"       "One. Two. Three. Four. Five. Six."
clean "list items count separately"  $'- One. Two. Three.\n- Four. Five. Six. Seven.'
finds "idiom"                        'idiom "under the hood"' "The cache lives under the hood."
finds "passive voice"                'passive voice "is blocked"' "The commit is blocked by the hook."
finds "passive, irregular verb"      'passive voice "was written"' "The file was written twice."
clean "adjective participle"         "I am interested in the result."
clean "--errors-only skips passive"  "The commit is blocked by the hook." --errors-only
clean "quoted text is not checked"   'Write "the commit is blocked" as "the hook blocks the commit".'
clean "code blocks are skipped"      $'Run it.\n```\n'"$long"$'\n```'
clean "blockquotes are skipped"      $'> '"$long"
clean "tables are skipped"           "| $long |"
clean "inline code is one word"      'Run `git commit -m "a very long message with many words in it to pad the count up past the limit"` now.'
clean "e.g. does not end a sentence" "Use a short form, e.g. Foo. It works."

# --- Stop and UserPromptSubmit hooks -------------------------------------------
session="test-$$-$RANDOM"
transcript="${tmp}/t.jsonl"
{
  jq -cn '{type:"user", message:{role:"user", content:"first prompt"}}'
  jq -cn --arg t "$long" '{type:"assistant", message:{role:"assistant", content:[{type:"text", text:$t}]}}'
  jq -cn '{type:"user", message:{role:"user", content:"second prompt"}}'
  jq -cn '{type:"assistant", message:{role:"assistant", content:[{type:"text", text:"I ran the tests."},{type:"tool_use", id:"x", name:"Bash", input:{}}]}}'
  jq -cn '{type:"user", message:{role:"user", content:[{type:"tool_result", tool_use_id:"x", content:"ok"}]}}'
  jq -cn '{type:"assistant", message:{role:"assistant", content:[{type:"text", text:"The commit is blocked by the hook."}]}}'
} >"$transcript"
payload="$(jq -cn --arg p "$transcript" --arg s "$session" '{session_id:$s, transcript_path:$p, hook_event_name:"Stop"}')"

out="$(bash "$wrapper" stop <<<"$payload")"
if [[ "$out" == *'"systemMessage"'*"1 issue"* ]]; then ok "stop: reports only this turn's text"; else bad "stop: reports only this turn's text" "$out"; fi

out="$(bash "$wrapper" prompt <<<"$payload")"
if [[ "$out" == *'"additionalContext"'*'passive voice'* ]]; then ok "prompt: hands the findings to Claude"; else bad "prompt: hands the findings to Claude" "$out"; fi

out="$(bash "$wrapper" prompt <<<"$payload")"
if [[ -z "$out" ]]; then ok "prompt: findings are used once"; else bad "prompt: findings are used once" "$out"; fi

jq -cn '{type:"assistant", message:{role:"assistant", content:[{type:"text", text:"All done."}]}}' >"${tmp}/clean.jsonl"
out="$(bash "$wrapper" stop <<<"$(jq -cn --arg p "${tmp}/clean.jsonl" --arg s "$session" '{session_id:$s, transcript_path:$p}')")"
if [[ -z "$out" ]]; then ok "stop: a clean reply prints nothing"; else bad "stop: a clean reply prints nothing" "$out"; fi

out="$(bash "$wrapper" stop <<<"not json")"; status=$?
if [[ "$status" == 0 && -z "$out" ]]; then ok "stop: bad payload is ignored"; else bad "stop: bad payload is ignored" "exit $status: $out"; fi

printf '\n%d passed, %d failed\n' "$pass" "$fail"
(( fail == 0 ))
