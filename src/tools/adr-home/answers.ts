// The structured chat line an answer travels as (ADR-0011 Iteration 4, QST-ANSWER-CHANNEL):
//
//   ADR-ANSWER ADR-0011 QST-ANSWER-CHANNEL: A — Inbox only
//   any details on the following lines
//
// The home page's Answer button posts it through `huddo.submit(…, { announce })`, and Huddo
// credits the line to whoever clicked (probe, 2026-12-03). Typing the same line into the chat
// by hand works too. The line's TEXT says which question; only the line's SENDER (set by
// Huddo, not by the page) says whose answer it is.

// Long answers (ADR-0011 Iteration 10): Huddo limits an `announce` line to 280 characters,
// though a typed chat message may hold 3,000. So the Answer button sends a long answer as
// numbered parts, each its own announce (and so each credited to the clicker by Huddo):
//
//   ADR-ANSWER ADR-0008 QST-NAME-PREFILL (1/2): A — Fill in the last name … but I want
//   ADR-ANSWER ADR-0008 QST-NAME-PREFILL (2/2): to change a little bit …
//
// The page splits at a space and drops it, so the parts are joined with one space. (A word
// longer than a whole part is cut where it must be, and gains a space when joined; answers
// don't have such words in practice.)

export const ANSWER_PREFIX = "ADR-ANSWER";
/** Kept well under Huddo's 3,000-character message cap. */
export const ANSWER_MAX = 2500;
/** Huddo's cap on a home page `announce` line (its error says "limited to 280 characters"). */
export const ANNOUNCE_MAX = 280;

export interface AnswerRef {
  /** "0011" */
  adr: string;
  /** "QST-ANSWER-CHANNEL" */
  handle: string;
}

export function answerLine(ref: AnswerRef, text: string): string {
  return `${ANSWER_PREFIX} ADR-${ref.adr} ${ref.handle}: ${text.trim()}`;
}

const LINE = /^ADR-ANSWER\s+ADR-(\d{4})\s+(QST-[A-Za-z0-9-]{1,24})(?:\s+\((\d{1,2})\/(\d{1,2})\))?:[ \t]*([\s\S]*)$/;

export interface AnswerLine extends AnswerRef {
  text: string;
  /** Set when this line is part i of n of a long answer. */
  part?: { i: number; n: number };
}

export function parseAnswerLine(message: string): AnswerLine | null {
  const m = LINE.exec(message.trim());
  if (!m) return null;
  const text = m[5]!.trim();
  if (!text) return null;
  if (m[3] === undefined) return { adr: m[1]!, handle: m[2]!, text };
  const i = Number(m[3]);
  const n = Number(m[4]);
  return i >= 1 && i <= n ? { adr: m[1]!, handle: m[2]!, text, part: { i, n } } : null;
}

/** The answer a complete set of parts carries (see the note at the top). */
export function joinParts(texts: string[]): string {
  return texts.join(" ");
}
