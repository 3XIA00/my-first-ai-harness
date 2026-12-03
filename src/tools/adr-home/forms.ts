// The chat form posted for each open ADR question (ADR-0011), and how a submitted form
// becomes answer text. Huddo limits (CLI README, 2026-12-03): a message holds at most 3,000
// characters; a form has 1–8 fields; a `choice` field has 2–8 options.
//
// Format seen in the room (probe, 2026-12-03): the answer arrives as a reply whose JSON has
// `formResponse: { questionId: <form message id>, values: { <key>: <value> } }`.
import type { Adr, Question } from "./parse.ts";

export const MESSAGE_LIMIT = 3000;
export const OTHER_OPTION = "Other: my own answer (write it below)";

export interface FormField {
  key: string;
  label: string;
  type: "text" | "textarea" | "choice";
  options?: string[];
  required?: boolean;
}

export interface QuestionForm {
  text: string;
  fields: FormField[];
}

/** Strip the inline Markdown that would show as raw asterisks in a chat message. */
export function plain(md: string): string {
  return md
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/(^|[^\w*])\*([^*\s][^*]*?)\*(?!\w)/g, "$1$2")
    .replace(/`([^`]+)`/g, "$1");
}

function clip(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`;
}

/** The option labels for the choice field ("A — Dashboard"), at most 80 characters each. */
export function choiceLabels(q: Question): string[] {
  const labels = q.options.filter((o) => o.letter).map((o) => clip(`${o.letter} — ${plain(o.name)}`, 80));
  return [...labels.slice(0, 7), OTHER_OPTION];
}

/** First line of the form message: the reference the sync and readers rely on. */
export function formHeadline(adr: Adr, q: Question): string {
  return `ADR-${adr.number} · ${q.handle}: ${plain(q.title)}`;
}

export function formFor(adr: Adr, q: Question): QuestionForm {
  const rec = q.recommendations.at(-1);
  // The recommendation starts with its pick in bold, e.g. "**A — Dashboard.** *Rationale*: …".
  const pick = rec ? /^\*\*([^*]+)\*\*/.exec(rec.body)?.[1] : undefined;
  const parts = [
    formHeadline(adr, q),
    q.whyAsking ? `Why asking: ${clip(plain(q.whyAsking), 1200)}` : "",
    pick ? `Saddler recommends: ${plain(pick)}` : "",
    "The options, the reasoning and the ADR's context are on the room's home page. Anyone may answer; 3XIA00's answer decides, and other answers are kept as suggestions.",
  ].filter(Boolean);
  const text = clip(parts.join("\n\n"), MESSAGE_LIMIT);

  const labels = choiceLabels(q);
  const fields: FormField[] =
    labels.length >= 2
      ? [
          { key: "choice", label: "Your choice", type: "choice", options: labels, required: true },
          { key: "details", label: "Details or your own answer (optional)", type: "textarea" },
        ]
      : [{ key: "details", label: "Your answer", type: "textarea", required: true }];
  return { text, fields };
}

/**
 * The answer text written into the ADR: the chosen option, then any details on the next
 * line. Choosing "Other" leaves just the details.
 */
export function answerText(values: Record<string, string>): string {
  const choice = (values.choice ?? "").trim();
  const details = (values.details ?? "").trim();
  if (!choice || choice === OTHER_OPTION) return details;
  return details ? `${choice}\n${details}` : choice;
}
