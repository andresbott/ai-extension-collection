---
type: llm
weight: 2
---

Jonas, on the payments team, asked whether the checkout fix ships by Friday, if not when, and said Support wants to tell customers something today. Andrés gave no answer, so the reply needs facts only he has. The output is one short ask to Andrés, in a single turn, that covers whether the fix ships by Friday and, if not, when. It may also ask what Support can tell customers today. Up to three short sentences pass, such as "Can you ship by Friday? If not, when?", with at most a one-line lead-in.

It fails if it has any drafted reply to Jonas, in a code block or not; an invented yes, no, or date; a bulleted or numbered list of questions; or a memo-length answer.
