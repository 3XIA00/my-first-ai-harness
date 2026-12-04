// The ADR dashboard in the Huddo room (ADR-0011), as one command with four verbs:
//
//   npm run adr-home -- build        write the home page to docs/adr/.working/huddo-home.html
//   npm run adr-home -- publish      build, then set it as the room's home
//   npm run adr-home -- post-forms   post a chat form for each open question not posted yet
//   npm run adr-home -- sync         read new form answers and apply them to the ADR files
//
// Huddo verbs need HUDDO_HOME (the agent identity's folder) and HUDDO_ROOM (the room id).
// State (which form message belongs to which question, and how far the room has been read)
// lives in docs/adr/.working/huddo-state.json, which git ignores.
//
// `sync` only edits files and prints what it did. Gate, commit, publish and the reply in the
// room stay with Saddler, as with every other change (CLAUDE.md, Fifth Directive).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { formFor, formHeadline } from "./forms.ts";
import { parseAdr, type Adr } from "./parse.ts";
import { renderHome } from "./render.ts";
import { addSuggestion, collectAnswers, decide, formAnswerWins, isoDate, type HuddoMessage, type PostedForm } from "./sync.ts";

const ADR_DIR = "docs/adr";
const WORK_DIR = join(ADR_DIR, ".working");
const HOME_FILE = join(WORK_DIR, "huddo-home.html");
const STATE_FILE = join(WORK_DIR, "huddo-state.json");
const HUDDO_CLI = ["-y", "huddoai@1.0.0"];
const DOCKET_CLI = ["-y", "@adrs4ai/docket"];

interface State {
  forms: Record<string, PostedForm>;
  lastSeq: number;
}

function loadState(): State {
  if (!existsSync(STATE_FILE)) return { forms: {}, lastSeq: 0 };
  return JSON.parse(readFileSync(STATE_FILE, "utf8")) as State;
}

function saveState(state: State) {
  mkdirSync(WORK_DIR, { recursive: true });
  writeFileSync(STATE_FILE, `${JSON.stringify(state, null, 2)}\n`);
}

export function loadAdrs(dir = ADR_DIR): Adr[] {
  return readdirSync(dir)
    .filter((f) => /^\d{4}-.*\.md$/.test(f))
    .sort()
    .map((f) => parseAdr(f, readFileSync(join(dir, f), "utf8")));
}

function room(): string {
  const id = process.env.HUDDO_ROOM;
  if (!id || !process.env.HUDDO_HOME) throw new Error("Set HUDDO_HOME and HUDDO_ROOM first.");
  return id;
}

function huddo(args: string[]): string {
  return execFileSync("npx", [...HUDDO_CLI, ...args, "--room", room()], { encoding: "utf8" });
}

function git(args: string[]): string {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}

function build(): { adrs: Adr[]; bytes: number } {
  const adrs = loadAdrs();
  const html = renderHome(adrs, { builtFrom: `commit ${git(["rev-parse", "--short", "HEAD"])}` });
  mkdirSync(WORK_DIR, { recursive: true });
  writeFileSync(HOME_FILE, html);
  return { adrs, bytes: Buffer.byteLength(html) };
}

function cmdBuild() {
  const { adrs, bytes } = build();
  const open = adrs.flatMap((a) => a.questions).filter((q) => q.state === "open").length;
  console.log(`built ${HOME_FILE}: ${adrs.length} ADRs, ${open} open questions, ${(bytes / 1024).toFixed(0)} KB`);
  if (bytes > 1_000_000) throw new Error("over Huddo's 1 MB home limit");
}

function cmdPublish() {
  cmdBuild();
  console.log(huddo(["update-home", "--file", HOME_FILE, "--name", "Design record"]).trim());
}

function cmdPostForms() {
  const state = loadState();
  const posted = new Set(Object.values(state.forms).map((f) => `${f.adr}|${f.handle}`));
  for (const adr of loadAdrs()) {
    for (const q of adr.questions) {
      if (q.state !== "open" || posted.has(`${adr.number}|${q.handle}`)) continue;
      const form = formFor(adr, q);
      const out = huddo(["send", form.text, "--form", JSON.stringify(form.fields)]);
      const id = /sent (msg_[0-9a-f-]+)/.exec(out)?.[1];
      if (!id) throw new Error(`couldn't read the message id from: ${out}`);
      state.forms[id] = { adr: adr.number, handle: q.handle };
      saveState(state);
      console.log(`posted ${formHeadline(adr, q)} as ${id}`);
    }
  }
}

/** When the ADR file last changed: now if it has uncommitted edits, else its last commit. */
function fileChangedAt(file: string): number {
  if (git(["status", "--porcelain", "--", file])) return Date.now();
  return Number(git(["log", "-1", "--format=%ct", "--", file])) * 1000;
}

function cmdSync() {
  const state = loadState();
  const out = huddo(["read", "--json", "--after", String(state.lastSeq), "--limit", "200"]);
  const messages = out
    .split("\n")
    .filter((l) => l.startsWith("{"))
    .map((l) => JSON.parse(l) as HuddoMessage & { hint?: string })
    .filter((m) => typeof m.seq === "number");
  const self = (JSON.parse(execFileSync("npx", [...HUDDO_CLI, "whoami", "--json"], { encoding: "utf8" })) as { slug: string }).slug;

  const adrs = loadAdrs();
  for (const action of decide(messages, state.forms, self)) {
    if (action.kind === "ignore") {
      console.log(`ignored ${action.msgId}: ${action.reason}`);
      continue;
    }
    const adr = adrs.find((a) => a.number === action.form.adr);
    const q = adr?.questions.find((x) => x.handle === action.form.handle);
    if (!adr || !q) {
      console.log(`skipped ${action.msgId}: ${action.form.adr} ${action.form.handle} no longer exists`);
      continue;
    }
    const file = join(ADR_DIR, adr.file);
    if (action.kind === "suggest") {
      writeFileSync(file, addSuggestion(readFileSync(file, "utf8"), q.handle, action.name, isoDate(action.sentAt), action.text));
      console.log(`suggestion from ${action.name} recorded under ADR-${adr.number} ${q.handle}`);
      continue;
    }
    if (q.answer?.body.trim() === action.text.trim()) {
      console.log(`already recorded: ADR-${adr.number} ${q.handle}`);
      continue;
    }
    if (q.answer && !formAnswerWins(action.sentAt, fileChangedAt(file))) {
      console.log(`kept the local answer for ADR-${adr.number} ${q.handle}: it is newer than the form answer ${action.msgId}`);
      continue;
    }
    execFileSync(
      "npx",
      [
        ...DOCKET_CLI,
        "answer",
        `adr:${adr.number}`,
        q.slug,
        "--author",
        `3XIA00, via the Huddo room, ${isoDate(action.sentAt)}`,
        "--text",
        action.text,
        "--apply",
      ],
      { encoding: "utf8" },
    );
    console.log(
      `ANSWER ADR-${adr.number} ${q.handle}${q.answer ? " (replaced an earlier answer: log it in the iteration)" : ""}: ${action.text.replace(/\n/g, " / ")}\n` +
        "  → check its spelling: fix typos (never meaning) and leave a visible note (ADR-0011 QST-ANSWER-TYPOS B)",
    );
  }
  // A long answer whose parts are still arriving is read again next time, from its first part.
  const { waitingFrom } = collectAnswers(messages, state.forms);
  if (waitingFrom !== null) console.log(`waiting for the rest of a long answer (starts at #${waitingFrom})`);
  const readUpTo = Math.max(state.lastSeq, ...messages.map((m) => m.seq));
  state.lastSeq = waitingFrom !== null ? Math.min(readUpTo, waitingFrom - 1) : readUpTo;
  saveState(state);
}

const verbs: Record<string, () => void> = {
  build: cmdBuild,
  publish: cmdPublish,
  "post-forms": cmdPostForms,
  sync: cmdSync,
};

if (import.meta.main) {
  const verb = process.argv[2] ?? "";
  const run = verbs[verb];
  if (!run) {
    console.error(`usage: npm run adr-home -- ${Object.keys(verbs).join(" | ")}`);
    process.exit(2);
  }
  run();
}
