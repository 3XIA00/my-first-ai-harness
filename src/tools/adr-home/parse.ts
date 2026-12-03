// Reads this repo's ADR files into plain data for the Huddo room's home page (ADR-0011).
//
// The ADRs follow the ADRs4AI grammar: a `# Title`, a Status line (`- **Status**: …` in the
// full template, `* Status: …` in the MADR one), a `**TL;DR**:` line, and question blocks
// that start at `### QST-<HANDLE>: <title>` and end at a line that is exactly `---`.
// Inside a block: `- Status:`, `- Why asking:`, `- Need:`, an `Options:` list,
// `**Recommendation**: (by …)` paragraphs, and `**ANS:** (by …)`.
//
// Writing answers is NOT done here: the sync uses docket (the ADRs4AI CLI), which knows the
// grammar's write rules. Room suggestions are the one thing we write ourselves (sync.ts).

export type QuestionState = "open" | "answered" | "superseded" | "deferred" | "other";

export interface AdrOption {
  /** "A", "B", … (empty when the option line has no letter). */
  letter: string;
  /** The petname after the letter, e.g. "Dashboard". */
  name: string;
  /** The rest of the line (inline Markdown). */
  text: string;
}

export interface Byline {
  /** What's inside "(by …)", e.g. "Saddler 5.5, claude-opus-5-5, 2026-12-03". */
  byline: string;
  /** Markdown body. */
  body: string;
}

export interface Question {
  /** "QST-HOME-SCOPE" */
  handle: string;
  /** docket's section slug, "qst-home-scope" */
  slug: string;
  title: string;
  state: QuestionState;
  /** The whole status value, e.g. "answered — A, as a two-pane dashboard …". */
  statusText: string;
  whyAsking: string;
  need: string;
  options: AdrOption[];
  recommendations: Byline[];
  answer: Byline | null;
  /** Lines from the room's suggestions note (ADR-0011: other humans' answers, for reference). */
  suggestions: string[];
}

export interface Adr {
  /** "0011" */
  number: string;
  file: string;
  title: string;
  status: string;
  date: string;
  tldr: string;
  questions: Question[];
}

/** The placeholder an unanswered ANS slot carries (template grammar). */
const ANSWER_PLACEHOLDER = /^\[Fill this in\]/;

export const SUGGESTIONS_HEADER = (handle: string) =>
  `NOT: room suggestions for ${handle} (for reference; 3XIA00 decides)`;

export function questionState(statusText: string): QuestionState {
  const head = statusText.toLowerCase().split(/\s+[—–(-]\s*|\s*\(/)[0]!.trim();
  if (head === "unanswered" || head === "open" || head.startsWith("partially")) return "open";
  if (head === "answered") return "answered";
  if (head === "superseded") return "superseded";
  if (head === "deferred") return "deferred";
  return "other";
}

function stripBy(raw: string): string {
  const m = /\(by ([^)]*)\)/.exec(raw);
  return (m ? m[1]! : raw).trim();
}

function trimBlank(lines: string[]): string {
  return lines.join("\n").trim();
}

export function parseQuestionBlock(lines: string[]): Question {
  const heading = /^### (QST-[A-Za-z0-9-]+):\s*(.*)$/.exec(lines[0]!)!;
  const handle = heading[1]!;
  const q: Question = {
    handle,
    slug: handle.toLowerCase(),
    title: heading[2]!.trim(),
    state: "other",
    statusText: "",
    whyAsking: "",
    need: "",
    options: [],
    recommendations: [],
    answer: null,
    suggestions: [],
  };

  let mode: "head" | "options" | "rec" | "ans" = "head";
  let body: string[] = [];
  let current: Byline | null = null;
  const flush = () => {
    if (current) current.body = trimBlank(body);
    body = [];
  };

  for (const line of lines.slice(1)) {
    // "Why deferring" appears on questions that were parked rather than asked (ADR-0001).
    const field = /^- (Status|Why asking|Why deferring|Need):\s*(.*)$/.exec(line);
    if (mode === "head" && field) {
      if (field[1] === "Status") q.statusText = field[2]!.trim();
      if (field[1]!.startsWith("Why")) q.whyAsking = field[2]!.trim();
      if (field[1] === "Need") q.need = field[2]!.trim();
      continue;
    }
    if (/^Options:\s*$/.test(line)) {
      mode = "options";
      continue;
    }
    if (/^\*\*Recommendation\*\*:/.test(line)) {
      flush();
      current = { byline: stripBy(line), body: "" };
      q.recommendations.push(current);
      mode = "rec";
      continue;
    }
    if (/^\*\*ANS:\*\*/.test(line)) {
      flush();
      current = { byline: stripBy(line), body: "" };
      q.answer = current;
      mode = "ans";
      continue;
    }
    if (mode === "options") {
      const opt = /^- \*\*([A-Z0-9]{1,3})\s*[—–-]\s*(.+?)\*\*:?\s*(.*)$/.exec(line);
      if (opt) q.options.push({ letter: opt[1]!, name: opt[2]!.trim(), text: opt[3]!.trim() });
      else if (/^- /.test(line)) q.options.push({ letter: "", name: "", text: line.slice(2).trim() });
      else if (/^\s+\S/.test(line) && q.options.length) q.options.at(-1)!.text += ` ${line.trim()}`;
      continue;
    }
    if (mode === "rec" || mode === "ans") body.push(line);
  }
  flush();

  q.state = questionState(q.statusText);
  if (q.answer && ANSWER_PLACEHOLDER.test(q.answer.body)) q.answer = null;
  return q;
}

/** The question blocks of one file, with the line range each occupies (end = the `---` line, or -1). */
export function findQuestionBlocks(lines: string[]): Array<{ start: number; end: number }> {
  const blocks: Array<{ start: number; end: number }> = [];
  for (let i = 0; i < lines.length; i++) {
    if (!/^### QST-[A-Za-z0-9-]+:/.test(lines[i]!)) continue;
    let end = -1;
    for (let j = i + 1; j < lines.length; j++) {
      if (lines[j] === "---") {
        end = j;
        break;
      }
      if (/^#{1,3} /.test(lines[j]!)) break;
    }
    blocks.push({ start: i, end });
  }
  return blocks;
}

/** The suggestion lines recorded for a handle (see sync.ts addSuggestion). */
function suggestionsFor(lines: string[], handle: string): string[] {
  const header = lines.indexOf(SUGGESTIONS_HEADER(handle));
  if (header < 0) return [];
  const out: string[] = [];
  for (const line of lines.slice(header + 1)) {
    if (!line.startsWith("- ")) break;
    out.push(line.slice(2));
  }
  return out;
}

export function parseAdr(file: string, text: string): Adr {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const find = (re: RegExp) => {
    for (const line of lines) {
      const m = re.exec(line);
      if (m) return m[1]!.trim();
    }
    return "";
  };
  const questions = findQuestionBlocks(lines).map(({ start, end }) => {
    const stop = end >= 0 ? end : lines.findIndex((l, k) => k > start && /^#{1,3} /.test(l));
    const q = parseQuestionBlock(lines.slice(start, stop >= 0 ? stop : undefined));
    q.suggestions = suggestionsFor(lines, q.handle);
    return q;
  });
  return {
    number: /^(\d{4})-/.exec(file.split("/").at(-1)!)?.[1] ?? "",
    file: file.split("/").at(-1)!,
    title: find(/^# (.+)$/),
    status: find(/^[-*] (?:\*\*Status\*\*|Status):\s*(.+)$/),
    date: find(/^[-*] (?:\*\*Date\*\*|Date):\s*(.+)$/),
    tldr: find(/^\*\*TL;DR\*\*:\s*(.+)$/),
    questions,
  };
}
