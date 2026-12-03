// The home page as room members get it (ADR-0011): run in jsdom with its inline script, the
// way Huddo's sandbox runs it.
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { answerLine } from "./answers.ts";
import { loadAdrs } from "./cli.ts";
import { parseAdr, type Adr } from "./parse.ts";
import { renderHome } from "./render.ts";
import { addSuggestion } from "./sync.ts";

const adrs = loadAdrs();

function open(html: string) {
  const dom = new JSDOM(html, { runScripts: "dangerously" });
  const doc = dom.window.document;
  const visible = () => [...doc.querySelectorAll<HTMLElement>(".panel")].filter((p) => !p.hidden).map((p) => p.id);
  return { dom, doc, visible };
}

function adrText(file: string): string {
  return readFileSync(`docs/adr/${file}`, "utf8");
}

const ADR_0011 = adrs.find((a) => a.number === "0011")!;

/** The corpus with only ADR-0011 QST-HOME-SCOPE open, as if it were asked today. */
function withOneOpenQuestion(): Adr[] {
  const text = adrText(ADR_0011.file)
    .replace("- Status: answered — A, as a two-pane", "- Status: unanswered — was: A, as a two-pane")
    .replace(/\*\*ANS:\*\* \(by 3XIA00\)\nA\. If possible[^\n]*/, "**ANS:** (by [name])\n[Fill this in]");
  return adrs
    .map((a) => (a.number === "0011" ? parseAdr(a.file, text) : a))
    .map((a) => ({
      ...a,
      questions: a.questions.filter((q) => q.state !== "open" || q.handle === "QST-HOME-SCOPE"),
    }));
}

/** Stands in for Huddo's window.huddo; returns the announced lines. */
function fakeHuddo(dom: JSDOM): string[] {
  const announced: string[] = [];
  (dom.window as unknown as { huddo: unknown }).huddo = {
    submit: (_ops: unknown, opts: { announce: string }) => {
      announced.push(opts.announce);
      return Promise.resolve({ revision: 4, replayed: false, announced: true });
    },
  };
  return announced;
}

/** The corpus with nothing open. */
function withNothingOpen(): Adr[] {
  return adrs.map((a) => ({ ...a, questions: a.questions.filter((q) => q.state !== "open") }));
}

describe("the room's home page", () => {
  it("fits Huddo's limits: one file under 1 MB, nothing loaded from other sites", () => {
    const html = renderHome(adrs);
    expect(Buffer.byteLength(html)).toBeLessThan(1_000_000);
    // Huddo's sandbox blocks other sites; an external script or stylesheet would just break.
    expect(html).not.toMatch(/<script[^>]+src=/);
    expect(html).not.toMatch(/<link[^>]+stylesheet/);
  });

  it("lists every ADR on the left and shows a question's detail when clicked", () => {
    const { doc, visible } = open(renderHome(withNothingOpen()));
    expect(doc.querySelectorAll("nav .node.adr").length).toBe(adrs.length);
    expect(doc.querySelector("nav .summary")!.textContent).toContain("No open questions");
    expect(visible()).toEqual(["overview"]);

    doc.querySelector<HTMLElement>('[data-target="q-0011-qst-answer-trust"]')!.click();
    expect(visible()).toEqual(["q-0011-qst-answer-trust"]);
    const panel = doc.getElementById("q-0011-qst-answer-trust")!;
    expect(panel.querySelector("h2")!.textContent).toBe(
      "Whose room answers may change the local ADRs, and what may they change?",
    );
    expect(panel.querySelector(".rec .byline")!.textContent).toBe("Saddler 5.5, claude-opus-5-5, 2026-12-03");
    expect(panel.querySelector(".ans .byline")!.textContent).toBe("3XIA00");
    expect(panel.querySelectorAll(".options li").length).toBe(3);
    // Answered questions get no answer box.
    expect(panel.querySelector(".answer-box")).toBeNull();
  });

  it("opens on the first open question's own page, with the answer box there", () => {
    // One page per question (3XIA00: "we only need the huddo_adr2.png page"): no separate
    // inbox list repeating a shorter copy of the question.
    const { doc, visible } = open(renderHome(withOneOpenQuestion()));
    expect(doc.querySelector("nav .summary")!.textContent).toContain("Inbox: 1 open question");
    expect(visible()).toEqual(["q-0011-qst-home-scope"]);
    expect(doc.querySelectorAll(".answer-box").length).toBe(1);
    const radios = [...doc.querySelectorAll<HTMLInputElement>("#q-0011-qst-home-scope input[type=radio]")];
    expect(radios.map((r) => r.parentElement!.textContent!.trim())).toEqual([
      "A — Dashboard",
      "B — Open questions only",
      "C — Everything",
      "Other: my own answer (write it below)",
    ]);
  });

  it("posts the answer to the chat as an ADR-ANSWER line when Answer is clicked", async () => {
    // Huddo credits an announced line to whoever clicked (probe, 2026-12-03), so the line is
    // what Saddler trusts. Its text must be exactly what the sync parses.
    const { dom, doc } = open(renderHome(withOneOpenQuestion()));
    const announced = fakeHuddo(dom);
    const box = doc.querySelector<HTMLElement>("#q-0011-qst-home-scope .answer-box")!;
    box.querySelector<HTMLInputElement>('input[value="B — Open questions only"]')!.checked = true;
    box.querySelector("textarea")!.value = "keep the front page short";
    box.querySelector("button")!.click();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(announced).toEqual([
      answerLine({ adr: "0011", handle: "QST-HOME-SCOPE" }, "B — Open questions only\nkeep the front page short"),
    ]);
    expect(box.querySelector(".answer-status")!.textContent).toContain("Sent.");
  });

  it("sends only your own words when you pick Other", async () => {
    const { dom, doc } = open(renderHome(withOneOpenQuestion()));
    const announced = fakeHuddo(dom);
    const box = doc.querySelector<HTMLElement>("#q-0011-qst-home-scope .answer-box")!;
    box.querySelector<HTMLInputElement>("input.other")!.checked = true;
    box.querySelector("button")!.click();
    expect(box.querySelector(".answer-status")!.textContent).toBe("Write your answer in the box first.");

    box.querySelector("textarea")!.value = "D: a tabbed layout";
    box.querySelector("button")!.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(announced).toEqual([answerLine({ adr: "0011", handle: "QST-HOME-SCOPE" }, "D: a tabbed layout")]);
  });

  it("says how to answer when the page isn't running inside Huddo", () => {
    const { doc } = open(renderHome(withOneOpenQuestion()));
    const box = doc.querySelector<HTMLElement>("#q-0011-qst-home-scope .answer-box")!;
    box.querySelector("textarea")!.value = "my own answer";
    box.querySelector("button")!.click();
    expect(box.querySelector(".answer-status")!.textContent).toContain(
      "type this into the chat: ADR-ANSWER ADR-0011 QST-HOME-SCOPE: my own answer",
    );
  });

  it("shows a room suggestion as text, never as HTML", () => {
    // Suggestions are typed by other people in the room and end up in the ADR file, then on
    // this page that everyone opens. Markup in them must not run.
    const text = addSuggestion(
      adrText(ADR_0011.file),
      "QST-HOME-SCOPE",
      "Mina",
      "2026-12-04",
      'B <img src=x onerror="document.title=1">',
    );
    const { doc } = open(renderHome([parseAdr(ADR_0011.file, text)]));
    const suggestion = doc.querySelector("#q-0011-qst-home-scope .suggest li")!;
    expect(suggestion.textContent).toContain('B <img src=x onerror="document.title=1">');
    expect(suggestion.querySelector("img")).toBeNull();
  });
});

describe("Regression tests", () => {
  it("Answer works inside Huddo's sandboxed frame, where form submission never reaches the page", async () => {
    // Bug (2026-12-03): 3XIA00 clicked Answer in the room and nothing happened. Huddo shows
    // the home in a sandboxed iframe; without `allow-forms`, the browser blocks a form's
    // submission before the submit event fires. The Answer button was a <form> submit
    // button listening for "submit", so it never ran. jsdom has no sandbox, which is why the
    // earlier test passed. Here a capturing listener swallows every submit event, as the
    // sandbox does. Fixed by making Answer a plain button with a click handler.
    const { dom, doc } = open(renderHome(withOneOpenQuestion()));
    doc.addEventListener("submit", (e) => e.stopImmediatePropagation(), true);
    const announced = fakeHuddo(dom);
    const box = doc.querySelector<HTMLElement>("#q-0011-qst-home-scope .answer-box")!;
    box.querySelector<HTMLInputElement>('input[value="A — Dashboard"]')!.checked = true;
    box.querySelector("button")!.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(announced).toEqual([answerLine({ adr: "0011", handle: "QST-HOME-SCOPE" }, "A — Dashboard")]);
  });
});
