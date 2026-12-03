// The structured chat line an answer travels as (ADR-0011 Iteration 4, QST-ANSWER-CHANNEL):
//
//   ADR-ANSWER ADR-0011 QST-ANSWER-CHANNEL: A — Inbox only
//   any details on the following lines
//
// The home page's Answer button posts it through `huddo.submit(…, { announce })`, and Huddo
// credits the line to whoever clicked (probe, 2026-12-03). Typing the same line into the chat
// by hand works too. The line's TEXT says which question; only the line's SENDER (set by
// Huddo, not by the page) says whose answer it is.

export const ANSWER_PREFIX = "ADR-ANSWER";
/** Kept well under Huddo's 3,000-character message cap. */
export const ANSWER_MAX = 2500;

export interface AnswerRef {
  /** "0011" */
  adr: string;
  /** "QST-ANSWER-CHANNEL" */
  handle: string;
}

export function answerLine(ref: AnswerRef, text: string): string {
  return `${ANSWER_PREFIX} ADR-${ref.adr} ${ref.handle}: ${text.trim()}`;
}

const LINE = /^ADR-ANSWER\s+ADR-(\d{4})\s+(QST-[A-Za-z0-9-]{1,24}):[ \t]*([\s\S]*)$/;

export function parseAnswerLine(message: string): (AnswerRef & { text: string }) | null {
  const m = LINE.exec(message.trim());
  if (!m) return null;
  const text = m[3]!.trim();
  return text ? { adr: m[1]!, handle: m[2]!, text } : null;
}
