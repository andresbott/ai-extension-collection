#!/usr/bin/env python3
# Writing-style checker for the "Write in plain technical English" rules in
# context/working-with-the-user.md (adapted from Simplified Technical English).
# Stdlib only. It checks what a script can measure: sentence length, paragraph
# length, passive voice (a heuristic), and a list of common idioms. It skips
# code blocks, inline code, tables, headings, and blockquotes, so quoted
# material is not checked.
#
#   style-check.py text    Check text on stdin. Prints one finding per line;
#                          exit 1 when there are findings, 0 when clean.
#                          --errors-only: skip passive voice (a heuristic that
#                          may be fine when nobody knows who acts).
#   style-check.py stop    Claude Code Stop hook. Checks the assistant text of
#                          the turn that just ended, saves the findings for the
#                          next turn, and shows the user a one-line summary.
#   style-check.py prompt  Claude Code UserPromptSubmit hook. Hands the saved
#                          findings to Claude as context, then deletes them.
import json
import os
import re
import sys
import tempfile

MAX_WORDS = 25
MAX_SENTENCES = 6
MAX_FINDINGS = 10

IDIOMS = [
    "under the hood", "out of the box", "low-hanging fruit", "at the end of the day",
    "boils down to", "boil down to", "in a nutshell", "rule of thumb", "silver bullet",
    "game changer", "game-changer", "on the fly", "heads up", "heads-up", "ballpark",
    "nail down", "double-edged sword", "moving parts", "rabbit hole", "bells and whistles",
    "tip of the iceberg", "no-brainer", "back to square one", "elephant in the room",
    "kick the can", "cut corners", "play it by ear", "on the same page", "touch base",
    "circle back", "hit the ground running", "deep dive", "deep-dive", "sweet spot",
    "behind the scenes", "by the same token", "belt and braces", "belt and suspenders",
    "chicken-and-egg", "catch-22", "knock-on effect", "ducks in a row", "plays nicely",
    "it's worth noting", "it is worth noting", "needless to say", "at this point in time",
]
IDIOM_RE = re.compile(r"(?<![\w-])(" + "|".join(re.escape(i) for i in IDIOMS) + r")(?![\w-])", re.I)

IRREGULAR = (
    "built|done|made|given|taken|written|shown|seen|known|found|kept|left|sent|held|told|"
    "thrown|broken|chosen|driven|forgotten|hidden|stolen|spoken|bound|brought|bought|caught|"
    "meant|paid|said|sold|spent|struck|taught|thought|understood|drawn|grown|frozen|torn|"
    "overridden|rewritten|run|set|put|read|split|shut|hit"
)
PASSIVE_RE = re.compile(
    r"\b(am|is|are|was|were|be|been|being|gets?|got|gotten)\s+(?:\w+ly\s+)?"
    r"(\w{2,}ed|" + IRREGULAR + r")\b",
    re.I,
)
# -ed words that are not participles, or participles used as plain adjectives.
NOT_PASSIVE = {
    "need", "speed", "embed", "feed", "seed", "shed", "indeed", "exceed", "proceed",
    "succeed", "bleed", "breed", "deed", "weed", "shred", "hundred", "bed", "red", "wed",
    "supposed", "interested", "worried", "excited", "tired", "bored", "pleased", "scared",
    "surprised", "married", "experienced", "advanced", "detailed", "complicated",
    "sophisticated", "dedicated", "limited", "related", "involved", "concerned", "based",
    "unrelated", "outdated", "aligned",
}

ABBREVIATIONS = {"e.g.": "eg", "i.e.": "ie", "etc.": "etc", "vs.": "vs", "approx.": "approx"}


def clean(text):
    """Drop what the rules do not cover and simplify markdown to plain prose."""
    out, fence = [], None
    for line in text.splitlines():
        stripped = line.strip()
        marker = re.match(r"(`{3,}|~{3,})", stripped)
        if fence:
            if marker and stripped.startswith(fence):
                fence = None
            continue
        if marker:
            fence = marker.group(1)
            continue
        if stripped.startswith((">", "|", "#")) or re.fullmatch(r"[-*_=\s]{3,}", stripped or "x"):
            out.append("")
            continue
        out.append(line)
    text = "\n".join(out)
    text = re.sub(r"`[^`\n]*`", "CODE", text)
    text = re.sub(r"\[([^\]\n]*)\]\([^)\s]*\)", r"\1", text)
    text = re.sub(r"https?://\S+", "URL", text)
    text = re.sub(r"<[^>\n]+>", " ", text)
    text = re.sub(r"(\*\*|__|\*)", "", text)
    for abbr, plain in ABBREVIATIONS.items():
        text = re.sub(re.escape(abbr), plain, text, flags=re.I)
    return text


def units(text):
    """Paragraphs, with every list item as its own unit."""
    result, current = [], []
    for line in text.splitlines():
        if not line.strip():
            if current:
                result.append(" ".join(current))
            current = []
            continue
        if re.match(r"\s*([-*+]|\d+[.)])\s+", line) and current:
            result.append(" ".join(current))
            current = []
        current.append(re.sub(r"^\s*([-*+]|\d+[.)])\s+", "", line).strip())
    if current:
        result.append(" ".join(current))
    return [u for u in result if u.strip()]


def sentences(unit):
    parts = re.split(r"(?<=[.!?])[\"')\]]*\s+(?=[\"'(\[]?[A-Z0-9])", unit)
    return [p.strip() for p in parts if re.search(r"[A-Za-z]", p)]


def words(sentence):
    return [w for w in sentence.split() if re.search(r"[A-Za-z0-9]", w)]


def quote(s, limit=70):
    s = " ".join(s.split())
    return '"' + (s if len(s) <= limit else s[: limit - 1] + "…") + '"'


def check(text, errors_only=False):
    findings = []
    for unit in units(clean(text)):
        sents = sentences(unit)
        if len(sents) > MAX_SENTENCES:
            findings.append(f"paragraph has {len(sents)} sentences (max {MAX_SENTENCES}): {quote(sents[0])}")
        for s in sents:
            n = len(words(s))
            if n > MAX_WORDS:
                findings.append(f"sentence has {n} words (max {MAX_WORDS}): {quote(s)}")
            # Text in quotes is an example or someone else's words.
            own = re.sub(r'"[^"]*"|“[^”]*”', " ", s)
            for m in IDIOM_RE.finditer(own):
                findings.append(f'idiom "{m.group(1)}": {quote(s)}')
            if errors_only:
                continue
            for m in PASSIVE_RE.finditer(own):
                if m.group(2).lower() not in NOT_PASSIVE:
                    findings.append(f'passive voice "{m.group(0)}": {quote(s)}')
    return findings


def summarize(findings):
    if len(findings) <= MAX_FINDINGS:
        return findings
    return findings[:MAX_FINDINGS] + [f"…and {len(findings) - MAX_FINDINGS} more"]


def state_file(session_id):
    safe = re.sub(r"[^A-Za-z0-9_.-]", "_", session_id or "default")
    return os.path.join(tempfile.gettempdir(), f"coding-guides-style-{safe}.txt")


def text_blocks(content):
    if isinstance(content, str):
        return [content]
    if isinstance(content, list):
        return [b.get("text", "") for b in content if isinstance(b, dict) and b.get("type") == "text"]
    return []


def is_user_prompt(entry):
    """A prompt the user typed, not a tool result or injected context."""
    if entry.get("type") != "user" or entry.get("isMeta") or entry.get("isSidechain"):
        return False
    content = (entry.get("message") or {}).get("content")
    if isinstance(content, str):
        return True
    return isinstance(content, list) and any(
        isinstance(b, dict) and b.get("type") == "text" for b in content
    ) and not any(isinstance(b, dict) and b.get("type") == "tool_result" for b in content)


def turn_text(transcript_path):
    """All assistant text since the user's last prompt."""
    texts = []
    try:
        with open(transcript_path, encoding="utf-8") as f:
            for line in f:
                try:
                    entry = json.loads(line)
                except ValueError:
                    continue
                if not isinstance(entry, dict):
                    continue
                if is_user_prompt(entry):
                    texts = []
                elif entry.get("type") == "assistant" and not entry.get("isSidechain"):
                    texts.extend(text_blocks((entry.get("message") or {}).get("content")))
    except OSError:
        return ""
    return "\n\n".join(t for t in texts if t.strip())


def stop_hook(payload):
    text = turn_text(payload.get("transcript_path") or "")
    findings = check(text)
    path = state_file(payload.get("session_id"))
    if not findings:
        if os.path.exists(path):
            os.remove(path)
        return
    with open(path, "w", encoding="utf-8") as f:
        f.write("\n".join(summarize(findings)))
    print(json.dumps({"systemMessage": f"Style check: {len(findings)} issue(s) in the last reply; Claude gets them with your next prompt."}))


def prompt_hook(payload):
    path = state_file(payload.get("session_id"))
    try:
        with open(path, encoding="utf-8") as f:
            findings = f.read().strip()
        os.remove(path)
    except OSError:
        return
    if not findings:
        return
    context = (
        "Your previous reply broke the plain-technical-English rules in the coding guides "
        "(working-with-the-user.md). Apply them in this reply. Problems found:\n"
        + "\n".join(f"- {line}" for line in findings.splitlines())
    )
    print(json.dumps({"hookSpecificOutput": {"hookEventName": "UserPromptSubmit", "additionalContext": context}}))


def main(argv):
    mode = argv[1] if len(argv) > 1 else "text"
    if mode == "text":
        findings = check(sys.stdin.read(), errors_only="--errors-only" in argv)
        for line in summarize(findings):
            print(line)
        return 1 if findings else 0
    try:
        payload = json.load(sys.stdin)
    except ValueError:
        return 0
    if not isinstance(payload, dict):
        return 0
    if mode == "stop":
        stop_hook(payload)
    elif mode == "prompt":
        prompt_hook(payload)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
