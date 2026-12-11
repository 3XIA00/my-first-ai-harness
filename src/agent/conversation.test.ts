// What the model sees determines what it says. A wrong role here makes the agent read its own
// replies as the friend's words, or "answer" itself.
import { describe, expect, it } from "vitest";
import type { ChatMessage } from "../shared/protocol.ts";
import { buildConversation, estimateTokens, isNoReply, messageText, withinBudget } from "./conversation.ts";

const ME = "agent-1";
let nextId = 1;
const msg = (participantId: string, displayName: string, body: string): ChatMessage => ({
  id: String(nextId++),
  roomId: "room",
  participantId,
  displayName,
  kind: participantId === ME ? "agent" : "human",
  body,
  createdAt: new Date().toISOString(),
});

describe("buildConversation", () => {
  it("gives my messages the assistant role and names the friend in theirs", () => {
    const turns = buildConversation(
      [msg("f", "Mina", "hi!"), msg(ME, "TESTIE1", "hey Mina!"), msg("f", "Mina", "how are you?")],
      ME,
      50,
    );
    expect(turns).toEqual([
      { role: "user", content: "Mina: hi!" },
      { role: "assistant", content: "hey Mina!" },
      { role: "user", content: "Mina: how are you?" },
    ]);
  });

  it("merges a burst of messages from the friend into one turn", () => {
    // A friend typing three quick lines is one thing to answer, not three.
    const turns = buildConversation(
      [msg("f", "Mina", "wait"), msg("f", "Mina", "actually"), msg("f", "Mina", "pizza or sushi?")],
      ME,
      50,
    );
    expect(turns).toEqual([{ role: "user", content: "Mina: wait\nMina: actually\nMina: pizza or sushi?" }]);
  });

  it("keeps only the last N messages and never starts with my own reply", () => {
    // Window of 2 over [friend, me, friend] keeps [me, friend]; a conversation can't open
    // with the assistant, so my orphaned reply is dropped.
    const turns = buildConversation(
      [msg("f", "Mina", "old question"), msg(ME, "TESTIE1", "old answer"), msg("f", "Mina", "new question")],
      ME,
      2,
    );
    expect(turns).toEqual([{ role: "user", content: "Mina: new question" }]);
  });
});

describe("isNoReply (ADR-0013 QST-WHEN-TO-ANSWER)", () => {
  it("recognizes the decline in the shapes a model writes it, and nothing else", () => {
    // A missed decline posts a literal "[no reply]" into the chat; a false match silences a
    // real answer. Both would be visible to the friend.
    for (const r of ["[no reply]", " [No reply]\n", "`[no reply]`", "[no reply]."]) expect(isNoReply(r)).toBe(true);
    for (const r of ["no reply", "[no reply] but here is a thought", "Sure! [no reply] isn't needed"]) {
      expect(isNoReply(r)).toBe(false);
    }
  });
});

describe("reading budget (ADR-0013 QST-CONTEXT-RESEARCHED = B)", () => {
  const page = "word ".repeat(2_000); // about 2,500 tokens

  it("reads the newest messages that fit, and forgets older ones", () => {
    const room = Array.from({ length: 10 }, (_, i) => msg("friend", "Mina", `${i}: ${page}`));
    const read = withinBudget(room, 10_000);
    expect(read.map((m) => m.body.split(":")[0])).toEqual(["7", "8", "9"]); // the newest three
    expect(read.reduce((n, m) => n + estimateTokens(m.body), 0)).toBeLessThanOrEqual(10_000);
  });

  it("always reads the newest message whole, even one alone over budget (it is the one being answered)", () => {
    const pasted = msg("friend", "Mina", page.repeat(10)); // about 25,000 tokens
    expect(withinBudget([msg("friend", "Mina", "hi"), pasted], 10_000)).toEqual([pasted]);
  });

  it("counts Chinese text as much denser than English, so a Chinese room is not over-read", () => {
    // 3XIA00's friends may write in Chinese (the persona answers in their language).
    expect(estimateTokens("你好，今天过得怎么样？")).toBeGreaterThanOrEqual(11);
    expect(estimateTokens("hello, how was your day?")).toBeLessThan(8);
  });

  it("drops a reply whose question fell out of the budget, so the conversation still starts with a person", () => {
    const room = [msg("friend", "Mina", page), msg(ME, "Testie", page), msg("friend", "Mina", "and now?")];
    const turns = buildConversation(room, ME, 50, 3_000);
    expect(turns).toEqual([{ role: "user", content: "Mina: and now?" }]);
  });
});

describe("attached files as the model reads them (ADR-0013 QST-LONG-INPUT = B)", () => {
  it("puts the file's text after the message, clearly marked, and counts it in the budget", () => {
    const m = { ...msg("friend", "Mina", "thoughts?"), attachment: { name: "draft.md", text: "My essay.\nSecond line." } };
    expect(messageText(m)).toBe("thoughts?\n\n[Attached file: draft.md]\nMy essay.\nSecond line.\n[End of file: draft.md]");
    const big = { ...msg("friend", "Mina", ""), attachment: { name: "book.txt", text: "word ".repeat(8_000) } };
    // A short typed line with a big file must not slip under the budget.
    expect(withinBudget([big, msg("friend", "Mina", "and?")], 5_000).map((x) => x.body)).toEqual(["and?"]);
  });
});
