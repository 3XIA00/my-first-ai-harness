// The home page as room members get it (ADR-0011): run in jsdom with its inline script, the
// way Huddo's sandbox runs it.
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { loadAdrs } from "./cli.ts";
import { parseAdr } from "./parse.ts";
import { renderHome } from "./render.ts";
import { addSuggestion } from "./sync.ts";

const adrs = loadAdrs();

function open(html: string) {
  const dom = new JSDOM(html, { runScripts: "dangerously" });
  const doc = dom.window.document;
  const visible = () => [...doc.querySelectorAll<HTMLElement>(".panel")].filter((p) => !p.hidden).map((p) => p.id);
  return { doc, visible };
}

/** ADR-0011 with QST-HOME-SCOPE reset to unanswered, as if it were asked today. */
function withOpenQuestion() {
  const file = adrs.find((a) => a.number === "0011")!;
  const text = parseAdrText(file.file)
    .replace("- Status: answered — A, as a two-pane", "- Status: unanswered — was: A, as a two-pane")
    .replace(/\*\*ANS:\*\* \(by 3XIA00\)\nA\. If possible[^\n]*/, "**ANS:** (by [name])\n[Fill this in]");
  return adrs.map((a) => (a.number === "0011" ? parseAdr(a.file, text) : a));
}

function parseAdrText(file: string): string {
  return readFileSync(`docs/adr/${file}`, "utf8");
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
    const { doc, visible } = open(renderHome(adrs));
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
  });

  it("opens on the first open question and says where to answer it", () => {
    const { doc, visible } = open(renderHome(withOpenQuestion()));
    expect(doc.querySelector("nav .summary")!.textContent).toContain("1 open question");
    expect(visible()).toEqual(["q-0011-qst-home-scope"]);
    expect(doc.querySelector("#q-0011-qst-home-scope .ans.pending")!.textContent).toContain(
      "Answer on this question's form in the chat",
    );
  });

  it("shows a room suggestion as text, never as HTML", () => {
    // Suggestions are typed by other people in the room and end up in the ADR file, then on
    // this page that everyone opens. Markup in them must not run.
    const file = adrs.find((a) => a.number === "0011")!.file;
    const text = addSuggestion(
      parseAdrText(file),
      "QST-HOME-SCOPE",
      "Mina",
      "2026-12-04",
      'B <img src=x onerror="document.title=1">',
    );
    const { doc } = open(renderHome([parseAdr(file, text)]));
    const suggestion = doc.querySelector("#q-0011-qst-home-scope .suggest li")!;
    expect(suggestion.textContent).toContain('B <img src=x onerror="document.title=1">');
    expect(suggestion.querySelector("img")).toBeNull();
  });
});
