// Turns form answers from the Huddo room into ADR changes (ADR-0011 Decision, "Who decides"):
//   - an answer from the person paired with Saddler (Huddo's `from_paired`) is 3XIA00's answer
//     and goes into the question's ANS slot;
//   - an answer from another human is a suggestion, kept in a NOT: note under the question;
//   - an answer from an agent is ignored ("humans only"). Huddo has no human/agent field, so
//     agents are recognized by the CLI's identity prefix `huddo-` (checked 2026-12-03). A
//     wrong guess only moves someone between "suggestion" and "ignored", never into ANS.
// An answer arrives either as an `ADR-ANSWER ADR-NNNN QST-…: text` line (the home page's
// Answer button, or typed by hand; answers.ts) or as a reply to a chat form Saddler posted.
// Nothing else a room message says is acted on, and answers are only ever used as text.
import { parseAnswerLine } from "./answers.ts";
import { answerText } from "./forms.ts";
import { findQuestionBlocks, SUGGESTIONS_HEADER } from "./parse.ts";

export interface HuddoMessage {
  seq: number;
  id: string;
  sender: string;
  sender_name: string;
  sentAt: number;
  from_paired: boolean;
  text?: string;
  formResponse?: { questionId: string; values: Record<string, string> };
}

export interface PostedForm {
  /** "0011" */
  adr: string;
  /** "QST-HOME-SCOPE" */
  handle: string;
}

export type Action =
  | { kind: "answer"; msgId: string; form: PostedForm; text: string; sentAt: number }
  | { kind: "suggest"; msgId: string; form: PostedForm; name: string; text: string; sentAt: number }
  | { kind: "ignore"; msgId: string; reason: string };

export function isAgentSlug(slug: string): boolean {
  return slug.startsWith("huddo-");
}

/** The question a message answers and the answer text, or null if it isn't an ADR answer. */
function answerIn(m: HuddoMessage, forms: Record<string, PostedForm>): { form: PostedForm; text: string } | null {
  if (m.formResponse) {
    const form = forms[m.formResponse.questionId];
    return form ? { form, text: answerText(m.formResponse.values) } : null;
  }
  const line = parseAnswerLine(m.text ?? "");
  return line ? { form: { adr: line.adr, handle: line.handle }, text: line.text } : null;
}

/**
 * Decide what each answer means. As Huddo does for forms, only each person's latest answer
 * to a question counts.
 */
export function decide(messages: HuddoMessage[], forms: Record<string, PostedForm>, self: string): Action[] {
  const latest = new Map<string, { m: HuddoMessage; form: PostedForm; text: string }>();
  for (const m of messages) {
    const found = answerIn(m, forms);
    if (!found) continue;
    const key = `${found.form.adr}|${found.form.handle}|${m.sender}`;
    const prev = latest.get(key);
    if (!prev || m.sentAt >= prev.m.sentAt) latest.set(key, { m, ...found });
  }

  const actions: Action[] = [];
  for (const { m, form, text } of [...latest.values()].sort((a, b) => a.m.sentAt - b.m.sentAt)) {
    if (!text) actions.push({ kind: "ignore", msgId: m.id, reason: "empty answer" });
    else if (m.from_paired) actions.push({ kind: "answer", msgId: m.id, form, text, sentAt: m.sentAt });
    else if (m.sender === self) actions.push({ kind: "ignore", msgId: m.id, reason: "Saddler's own answer" });
    else if (isAgentSlug(m.sender)) actions.push({ kind: "ignore", msgId: m.id, reason: `agent (${m.sender})` });
    else actions.push({ kind: "suggest", msgId: m.id, form, name: m.sender_name, text, sentAt: m.sentAt });
  }
  return actions;
}

/**
 * "The later answer wins" (ADR-0011): a form answer replaces an existing local answer only if
 * it was sent after the ADR file last changed. `fileChangedAt` is null when the question has
 * no answer yet.
 */
export function formAnswerWins(formSentAt: number, fileChangedAt: number | null): boolean {
  return fileChangedAt === null || formSentAt > fileChangedAt;
}

export function isoDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Record another human's answer as a suggestion: a `NOT:` note right after the question
 * block's closing `---`, one line per person (a newer answer replaces that person's line).
 * Outside the block, so parsers never read it as the answer.
 */
export function addSuggestion(fileText: string, handle: string, name: string, date: string, text: string): string {
  const lines = fileText.split("\n");
  const block = findQuestionBlocks(lines).find(({ start }) => lines[start]!.startsWith(`### ${handle}:`));
  if (!block) throw new Error(`${handle} not found`);
  const flat = text.replace(/\s*\n\s*/g, " / ").trim();
  const safeName = name.replace(/[\n:]/g, " ").trim() || "someone";
  const entry = `- ${safeName} (${date}): ${flat}`;

  const header = SUGGESTIONS_HEADER(handle);
  const at = lines.indexOf(header);
  if (at >= 0) {
    let end = at + 1;
    while (end < lines.length && lines[end]!.startsWith("- ")) end++;
    const same = lines.slice(at + 1, end).findIndex((l) => l.startsWith(`- ${safeName} (`));
    if (same >= 0) lines[at + 1 + same] = entry;
    else lines.splice(end, 0, entry);
    return lines.join("\n");
  }

  if (block.end < 0) throw new Error(`${handle} has no closing ---`);
  lines.splice(block.end + 1, 0, "", header, entry);
  return lines.join("\n");
}
