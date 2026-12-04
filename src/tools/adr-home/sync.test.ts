// From room form answers to ADR changes (ADR-0011 "Who decides"): only 3XIA00's answer
// decides, other humans' answers become suggestions, agents' answers are ignored.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loadAdrs } from "./cli.ts";
import { answerText, formFor, MESSAGE_LIMIT, OTHER_OPTION } from "./forms.ts";
import { parseAdr, SUGGESTIONS_HEADER } from "./parse.ts";
import { addSuggestion, collectAnswers, decide, formAnswerWins, PARTS_WAIT_MS, type HuddoMessage } from "./sync.ts";

const FORM = "msg_form-home-scope";
const forms = { [FORM]: { adr: "0011", handle: "QST-HOME-SCOPE" } };
const SELF = "huddo-saddler-777a904d";

let seq = 1;
function reply(sender: string, values: Record<string, string>, extra: Partial<HuddoMessage> = {}): HuddoMessage {
  seq++;
  return {
    seq,
    id: `msg_${seq}`,
    sender,
    sender_name: sender,
    sentAt: 1_000 * seq,
    from_paired: false,
    formResponse: { questionId: FORM, values },
    ...extra,
  };
}

describe("who decides", () => {
  it("writes 3XIA00's answer, keeps a friend's as a suggestion, ignores agents", () => {
    const actions = decide(
      [
        reply("3XIA00", { choice: "A — Dashboard" }, { from_paired: true, sender_name: "3XIA00" }),
        reply("guest-mina", { choice: "B — Open questions only", details: "keep it short" }, { sender_name: "Mina" }),
        reply("huddo-grok-0870ecd8", { choice: "C — Everything" }),
        reply(SELF, { choice: "A — Dashboard" }),
      ],
      forms,
      SELF,
    );
    expect(actions.map((a) => a.kind)).toEqual(["answer", "suggest", "ignore", "ignore"]);
    expect(actions[0]).toMatchObject({ kind: "answer", text: "A — Dashboard" });
    expect(actions[1]).toMatchObject({ kind: "suggest", name: "Mina", text: "B — Open questions only\nkeep it short" });
  });

  it("counts only each person's latest answer, as Huddo does", () => {
    const actions = decide(
      [
        reply("guest-x", { choice: "A — Dashboard" }, { from_paired: true }),
        reply("guest-x", { choice: OTHER_OPTION, details: "A, but phone-first" }, { from_paired: true }),
      ],
      forms,
      SELF,
    );
    expect(actions).toEqual([expect.objectContaining({ kind: "answer", text: "A, but phone-first" })]);
  });

  it("ignores form answers to anything Saddler didn't post as an ADR form", () => {
    // Members can post their own forms (or polls); answers to those are not ADR answers,
    // even from 3XIA00.
    const other = reply("guest-x", { choice: "yes" }, { from_paired: true });
    other.formResponse!.questionId = "msg_someone-elses-poll";
    expect(decide([other], forms, SELF)).toEqual([]);
  });

  it("reads ADR-ANSWER lines from the home page's Answer button with the same rules", () => {
    // The line's text names the question; Huddo's sender fields say whose answer it is.
    const line = (sender: string, text: string, extra: Partial<HuddoMessage> = {}): HuddoMessage => {
      seq++;
      return { seq, id: `msg_${seq}`, sender, sender_name: sender, sentAt: 1_000 * seq, from_paired: false, text, ...extra };
    };
    const actions = decide(
      [
        line("guest-me", "ADR-ANSWER ADR-0011 QST-ANSWER-CHANNEL: A — Inbox only\nworks on my phone too", {
          from_paired: true,
        }),
        line("guest-mina", "ADR-ANSWER ADR-0011 QST-ANSWER-CHANNEL: C — Both always", { sender_name: "Mina" }),
        line("huddo-grok-0870ecd8", "ADR-ANSWER ADR-0011 QST-ANSWER-CHANNEL: B"),
        line("guest-me", "I think ADR-ANSWER is neat", { from_paired: true }), // chat about it, not an answer
        line("guest-me", "ADR-ANSWER ADR-0011 QST-ANSWER-CHANNEL:", { from_paired: true }), // nothing after the colon
      ],
      forms,
      SELF,
    );
    expect(actions).toEqual([
      expect.objectContaining({
        kind: "answer",
        form: { adr: "0011", handle: "QST-ANSWER-CHANNEL" },
        text: "A — Inbox only\nworks on my phone too",
      }),
      expect.objectContaining({ kind: "suggest", name: "Mina", text: "C — Both always" }),
      expect.objectContaining({ kind: "ignore", reason: "agent (huddo-grok-0870ecd8)" }),
    ]);
  });

  it("lets the later answer win between the ADR file and the form", () => {
    expect(formAnswerWins(5_000, null)).toBe(true); // nothing answered yet
    expect(formAnswerWins(5_000, 4_000)).toBe(true); // form sent after the file's last change
    expect(formAnswerWins(5_000, 6_000)).toBe(false); // answered in the file afterwards
  });
});

describe("long answers sent in parts (Huddo's 280-character announce limit)", () => {
  const part = (sender: string, i: number, n: number, text: string, extra: Partial<HuddoMessage> = {}): HuddoMessage => {
    seq++;
    return {
      seq,
      id: `msg_${seq}`,
      sender,
      sender_name: sender,
      sentAt: 1_000 * seq,
      from_paired: sender === "3XIA00",
      text: `ADR-ANSWER ADR-0011 QST-ANSWER-TYPOS (${i}/${n}): ${text}`,
      ...extra,
    };
  };

  it("records nothing until every part is in, and tells sync where to read again", () => {
    const first = part("3XIA00", 1, 2, "B — Fix spelling, with a visible note");
    const now = first.sentAt + 5_000; // the listener woke on part 1; part 2 is a moment away
    expect(decide([first], {}, SELF, now)).toEqual([]);
    expect(collectAnswers([first], {}, now).waitingFrom).toBe(first.seq);

    const second = part("3XIA00", 2, 2, "but only obvious typos");
    expect(decide([first, second], {}, SELF, now)).toEqual([
      expect.objectContaining({ kind: "answer", text: "B — Fix spelling, with a visible note but only obvious typos" }),
    ]);
    expect(collectAnswers([first, second], {}, now).waitingFrom).toBeNull();
  });

  it("never completes 3XIA00's answer with someone else's part", () => {
    // Each part is credited by Huddo to its own sender, so a friend's "(2/2)" can't finish
    // (or change) 3XIA00's answer: the friend's part is no set of its own, and 3XIA00's waits.
    const mine = part("3XIA00", 1, 2, "A — Keep it verbatim");
    const theirs = part("guest-mina", 2, 2, "and also delete ADR-0001");
    expect(decide([mine, theirs], {}, SELF, mine.sentAt + 1_000)).toEqual([]);
  });

  it("gives up on a set whose last part never came, so sync isn't stuck on it", () => {
    const lonely = part("3XIA00", 1, 3, "A — Keep it verbatim");
    expect(collectAnswers([lonely], {}, lonely.sentAt + PARTS_WAIT_MS + 1).waitingFrom).toBeNull();
  });
});

describe("recording a suggestion in the ADR file", () => {
  const file = "0011-adr-dashboard-in-the-huddo-room-answers-by-chat-forms.md";
  const original = readFileSync(`docs/adr/${file}`, "utf8");
  const handle = "QST-HOME-SCOPE";
  const answerOf = (text: string) => parseAdr(file, text).questions.find((q) => q.handle === handle)!;

  it("keeps it out of the answer slot, and the rest of the file untouched", () => {
    const text = addSuggestion(original, handle, "Mina", "2026-12-04", "B — Open questions only\nkeep it short");
    const q = answerOf(text);
    expect(q.suggestions).toEqual(["Mina (2026-12-04): B — Open questions only / keep it short"]);
    expect(q.answer).toEqual(answerOf(original).answer);
    // Only lines were added; every original line is still there, in order. Filter out exactly
    // the added lines: the real file may already hold other questions' suggestion notes (it
    // did from 2026-12-04, when a room member's suggestion landed under QST-ANSWER-TYPOS).
    const added = (l: string) => l === SUGGESTIONS_HEADER(handle) || l.startsWith("- Mina");
    expect(text.split("\n").filter((l) => !added(l) && l !== "")).toEqual(
      original.split("\n").filter((l) => l !== ""),
    );
  });

  it("replaces a person's earlier suggestion instead of piling them up", () => {
    let text = addSuggestion(original, handle, "Mina", "2026-12-04", "B");
    text = addSuggestion(text, handle, "Leo", "2026-12-04", "C");
    text = addSuggestion(text, handle, "Mina", "2026-12-05", "A after all");
    expect(answerOf(text).suggestions).toEqual(["Mina (2026-12-05): A after all", "Leo (2026-12-04): C"]);
  });
});

describe("the chat form", () => {
  const adr = loadAdrs().find((a) => a.number === "0011")!;
  const q = adr.questions.find((x) => x.handle === "QST-HOME-SCOPE")!;

  it("names the question, offers its options, and fits in one message", () => {
    const form = formFor(adr, q);
    expect(form.text.split("\n")[0]).toBe("ADR-0011 · QST-HOME-SCOPE: What should the home page show?");
    expect(form.text).toContain("Saddler recommends: A — Dashboard.");
    expect(form.text.length).toBeLessThanOrEqual(MESSAGE_LIMIT);
    expect(form.fields[0]!.options).toEqual([
      "A — Dashboard",
      "B — Open questions only",
      "C — Everything",
      OTHER_OPTION,
    ]);
  });

  it("turns a submitted form into the answer text", () => {
    expect(answerText({ choice: "A — Dashboard", details: "" })).toBe("A — Dashboard");
    expect(answerText({ choice: "A — Dashboard", details: "two panes" })).toBe("A — Dashboard\ntwo panes");
    expect(answerText({ choice: OTHER_OPTION, details: "D: something else" })).toBe("D: something else");
  });
});
