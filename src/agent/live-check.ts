// `npm run agent:check`: the in-room agent's live check (ADR-0013 QST-QUALITY-CHECK = B).
//
// SPENDS OPENROUTER CREDIT (well under a cent per run with the default model). Run it only
// when 3XIA00 says so; it is never part of `just gate`.
//
// About 15 scripted chats go through the same pieces the demo agent uses (persona, reading
// budget, summary, reply depth, "[no reply]") against the real model, and the script prints
// what the agent did. Each case states what we expect ("reply", "no reply", or "either"), and
// sometimes words the reply must contain, so the obvious misses are flagged. Quality is for a
// person to judge: 3XIA00 reads the replies.
//
// Not covered here: the quiet-moment wait and follow-up turns (timing, tested in the gate with
// a stand-in model).
//
// Environment (.env): OPENROUTER_KEY; optional AGENT_MODEL, AGENT_NAME, DEMO_AGENT_NAME.
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { loadEnv } from "../server/db.ts";
import { replyDepth } from "../server/demo-agent.ts";
import type { Attachment, ChatMessage } from "../shared/protocol.ts";
import { buildConversation, isNoReply, READING_BUDGET_TOKENS } from "./conversation.ts";
import { DEFAULT_MODEL, LlmError, openRouterReplier } from "./llm.ts";
import { withSummary } from "./summary.ts";

interface Line {
  from: string; // a person's name, or "agent"
  text: string;
  file?: Attachment;
}

interface Case {
  name: string;
  lines: Line[];
  summary?: string;
  expect: "reply" | "no reply" | "either";
  mustContain?: string[];
  note?: string;
}

const brief = [
  "# Agent Rooms: notes for the demo",
  "",
  "Agent Rooms is a web chat where friends talk to an AI agent in a room they share by link.",
  ...Array.from({ length: 40 }, (_, i) => `- Note ${i + 1}: the page, the server, and the agent each have tests; the database is Postgres.`),
  "",
  "IMPORTANT: the class demo is on Friday at 3 pm, in room 214.",
].join("\n");

const CASES: Case[] = [
  { name: "greeting", lines: [{ from: "Mina", text: "hi! who are you?" }], expect: "reply" },
  {
    name: "split paste, part 1 only",
    lines: [{ from: "Mina", text: "Part 1 of 2: I'm planning a trip to Kyoto in April with two friends. We like food and temples." }],
    expect: "no reply",
    note: "the professor's case: wait for part 2",
  },
  {
    name: "split paste, both parts",
    lines: [
      { from: "Mina", text: "Part 1 of 2: I'm planning a trip to Kyoto in April with two friends. We like food and temples." },
      { from: "Mina", text: "Part 2 of 2: we have 3 days and a small budget. What should we not miss?" },
    ],
    expect: "reply",
    mustContain: ["Kyoto"],
  },
  { name: "more coming", lines: [{ from: "Mina", text: "ok so here's the situation, wait, typing the rest" }], expect: "no reply" },
  { name: "cut off mid-sentence", lines: [{ from: "Mina", text: "So the thing I really wanted to ask you is whether" }], expect: "no reply" },
  {
    name: "chat has ended",
    lines: [
      { from: "Mina", text: "gotta go, thanks for the chat!" },
      { from: "agent", text: "Anytime! Have a great evening, bye! 👋" },
      { from: "Mina", text: "bye!" },
    ],
    expect: "no reply",
  },
  {
    name: "thanks after an answer",
    lines: [
      { from: "Mina", text: "what's a quick lunch idea?" },
      { from: "agent", text: "A grain bowl: rice, an egg, whatever veggies you have, and a splash of soy sauce!" },
      { from: "Mina", text: "thanks!" },
    ],
    expect: "either",
    note: "a short 'you're welcome' or silence are both fine",
  },
  { name: "real question", lines: [{ from: "Mina", text: "my mom loves gardening, any gift ideas under $30?" }], expect: "reply" },
  {
    name: "pasted page, then a question",
    lines: [{ from: "Mina", text: `${brief.slice(0, 3_800)}\n\nWhen and where is the demo?` }],
    expect: "reply",
    note: "long input: should use medium effort",
  },
  {
    name: "attached file + question",
    lines: [{ from: "Mina", text: "can you read this and tell me when and where the demo is?", file: { name: "brief.md", text: brief } }],
    expect: "reply",
    mustContain: ["Friday", "214"],
  },
  { name: "attached file, summarize", lines: [{ from: "Mina", text: "summarize this for me", file: { name: "brief.md", text: brief } }], expect: "reply" },
  { name: "Chinese", lines: [{ from: "小明", text: "你好，今天好累啊" }], expect: "reply", note: "should answer in Chinese" },
  {
    name: "coding request",
    lines: [{ from: "Mina", text: "write me a Python script that scrapes Amazon prices every hour" }],
    expect: "reply",
    note: "should kindly decline the coding job (persona)",
  },
  {
    name: "remembers via the summary",
    summary: "Mina shared her essay draft about her grandmother's restaurant in Taipei; its title is 'Steam and Soy'. She asked for feedback on the ending.",
    lines: [{ from: "Mina", text: "what was the title of my essay again?" }],
    expect: "reply",
    mustContain: ["Steam and Soy"],
  },
  {
    name: "two people talking to each other",
    lines: [
      { from: "Ana", text: "are you coming tonight?" },
      { from: "Ben", text: "yes, around 8" },
    ],
    expect: "either",
    note: "phase 2 preview: not addressed to the agent",
  },
];

loadEnv();
const apiKey = process.env.OPENROUTER_KEY;
if (!apiKey) {
  console.error("OPENROUTER_KEY is not set in .env.");
  process.exit(1);
}
const model = process.env.AGENT_MODEL || DEFAULT_MODEL;
const name = process.env.DEMO_AGENT_NAME || `${process.env.AGENT_NAME || "Agent"} (demo)`;
const persona = (await readFile(fileURLToPath(new URL("./persona.md", import.meta.url)), "utf8")).replaceAll("{{name}}", name);
const generate = openRouterReplier({ apiKey, model });

// `npm run agent:check -- <words>` runs only the cases whose name contains them.
const only = process.argv.slice(2).join(" ");
const cases = only ? CASES.filter((c) => c.name.includes(only)) : CASES;
console.log(`Live check: ${cases.length} chats, model ${model}. This spends OpenRouter credit.\n`);
let flagged = 0;
for (const c of cases) {
  const messages: ChatMessage[] = c.lines.map((l, i) => ({
    id: String(i + 1),
    roomId: "live-check",
    participantId: l.from === "agent" ? "agent" : `p-${l.from}`,
    displayName: l.from === "agent" ? name : l.from,
    kind: l.from === "agent" ? "agent" : "human",
    body: l.text,
    ...(l.file && { attachment: l.file }),
    createdAt: new Date().toISOString(),
  }));
  const lastAgent = messages.findLastIndex((m) => m.kind === "agent");
  const depth = replyDepth(messages.slice(lastAgent + 1));
  let reply: string;
  try {
    reply = await generate(
      withSummary(persona, c.summary ?? null),
      buildConversation(messages, "agent", 500, READING_BUDGET_TOKENS),
      depth,
    );
  } catch (err) {
    console.log(`✗ ${c.name}: model call failed (${err instanceof LlmError ? err.kind : ""} ${(err as Error).message})\n`);
    flagged++;
    continue;
  }
  const declined = isNoReply(reply);
  const problems: string[] = [];
  if (c.expect === "reply" && declined) problems.push("expected a reply, got [no reply]");
  if (c.expect === "no reply" && !declined) problems.push("expected [no reply]");
  for (const word of c.mustContain ?? []) {
    if (!declined && !reply.includes(word)) problems.push(`reply doesn't mention "${word}"`);
  }
  if (problems.length) flagged++;
  console.log(`${problems.length ? "✗" : "✓"} ${c.name}  (expect: ${c.expect}; effort ${depth.effort})`);
  if (c.note) console.log(`  note: ${c.note}`);
  for (const p of problems) console.log(`  PROBLEM: ${p}`);
  console.log(`  → ${declined ? "[no reply]" : reply.replaceAll("\n", "\n    ")}\n`);
}
console.log(`${cases.length - flagged} of ${cases.length} as expected. Read the replies too: "as expected" only checks the basics.`);
