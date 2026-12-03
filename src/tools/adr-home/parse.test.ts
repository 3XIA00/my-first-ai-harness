// The parser against this repo's real ADRs (ADR-0011): if it misreads them, the room's home
// page shows empty cards or wrong answers to everyone in the room.
import { describe, expect, it } from "vitest";
import { loadAdrs } from "./cli.ts";
import { parseAdr } from "./parse.ts";

const adrs = loadAdrs();

describe("reading the real ADRs", () => {
  it("finds every ADR with its title, status and TL;DR, in both templates", () => {
    expect(adrs.length).toBeGreaterThanOrEqual(11);
    for (const adr of adrs) {
      expect(adr.number, adr.file).toMatch(/^\d{4}$/);
      expect(adr.title, adr.file).not.toBe("");
      expect(adr.status, adr.file).not.toBe("");
      expect(adr.tldr, adr.file).not.toBe("");
    }
    // ADR-0008 uses the MADR template ("* Status: …"), the others the full one.
    expect(adrs.find((a) => a.number === "0008")!.status).toBe("Implemented");
  });

  it("reads every answered question's answer, and its context even when it has no recommendation", () => {
    const answered = adrs.flatMap((a) => a.questions.filter((q) => q.state === "answered").map((q) => ({ a, q })));
    expect(answered.length).toBeGreaterThan(30);
    for (const { a, q } of answered) {
      expect(q.answer?.body, `${a.number} ${q.handle}`).toBeTruthy();
      expect(q.whyAsking, `${a.number} ${q.handle}`).not.toBe("");
    }
    // A deferred-then-answered question: "Why deferring" instead of "Why asking", and no
    // recommendation. Found by the first version of this test.
    const interop = adrs.find((a) => a.number === "0001")!.questions.find((q) => q.handle === "QST-AGENT-INTEROP")!;
    expect(interop.whyAsking).toMatch(/^The end goal is a room/);
    expect(interop.recommendations).toEqual([]);
  });

  it("reads a question the way the ADR Manager shows it", () => {
    const q = adrs.find((a) => a.number === "0011")!.questions.find((x) => x.handle === "QST-HOME-SCOPE")!;
    expect(q.title).toBe("What should the home page show?");
    expect(q.whyAsking).toMatch(/^The page holds up to 1 MB/);
    expect(q.need).toBe("pick a letter (or override — any shape answers)");
    expect(q.options.map((o) => `${o.letter} — ${o.name}`)).toEqual([
      "A — Dashboard",
      "B — Open questions only",
      "C — Everything",
    ]);
    expect(q.recommendations[0]!.byline).toBe("Saddler 5.5, claude-opus-5-5, 2026-12-03");
    expect(q.answer!.byline).toBe("3XIA00");
    expect(q.answer!.body).toMatch(/^A\. If possible/);
  });

  it("doesn't count superseded questions as open", () => {
    // docket's list-open includes ADR-0001's two superseded questions; the room page must
    // not tell everyone "2 open questions" when nothing needs an answer.
    const adr1 = adrs.find((a) => a.number === "0001")!;
    expect(adr1.questions.filter((q) => q.state === "superseded").map((q) => q.handle)).toEqual([
      "QST-BUILD-DEPTH",
      "QST-FIRST-MILESTONE",
    ]);
  });

  it("treats a fresh question (template placeholder) as open with no answer", () => {
    const adr = parseAdr(
      "0099-new.md",
      [
        "# New",
        "- **Status**: Draft",
        "**TL;DR**: x",
        "### QST-FRESH: Is it fresh?",
        "- Status: unanswered",
        "- Why asking: because",
        "",
        "**Recommendation**: (by Saddler 5.5, claude-opus-5-5, 2026-12-04)",
        "",
        "**A — Yes.** Fresh.",
        "",
        "**ANS:** (by [name])",
        "[Fill this in]   <!-- literal placeholder — parser-significant, do not paraphrase -->",
        "",
        "---",
      ].join("\n"),
    );
    expect(adr.questions[0]).toMatchObject({ handle: "QST-FRESH", state: "open", answer: null });
  });
});
