// Integration tests for the demo agent and the owner's switches (ADR-0009): a real room
// server on the Neon dev branch, a friend in a real WebSocket, and a stand-in model that
// honors the GenerateReply contract ("echo: <last line it was shown>"), as in harness.test.ts.
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import type { GenerateReply, ReplyOptions } from "../agent/llm.ts";
import { SUMMARY_PROMPT } from "../agent/summary.ts";
import type { ChatMessage, CreateRoomResponse, ServerEvent } from "../shared/protocol.ts";
import { createRoomServer, type RoomServer } from "./app.ts";
import { createPool, loadEnv, migrate } from "./db.ts";

const ADMIN = `admin-${randomUUID()}`;
const REAL_AGENT = `RealAgent-${randomUUID().slice(0, 8)}`;

let pool: pg.Pool;
const servers: RoomServer[] = [];
const sockets: WebSocket[] = [];
const createdRooms: string[] = [];

beforeAll(async () => {
  loadEnv();
  if (!process.env.DEV_BRANCH) {
    throw new Error("Tests need DEV_BRANCH (the Neon dev branch) in .env; refusing to use DATABASE_URL.");
  }
  pool = createPool(process.env.DEV_BRANCH);
  await migrate(pool);
});

afterEach(async () => {
  for (const s of sockets.splice(0)) s.close();
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

afterAll(async () => {
  if (createdRooms.length) await pool.query("DELETE FROM rooms WHERE id = ANY($1)", [createdRooms]);
  await pool.query("DELETE FROM settings WHERE key LIKE 'test-%'");
  await pool?.end();
});

const echo: GenerateReply = async (_system, conversation) =>
  `echo: ${conversation.at(-1)!.content.split("\n").at(-1)}`;

/** A server with a demo agent; each test gets its own switches (scope) and demo name. */
async function startServer(
  opts: {
    scope?: string;
    perRoomPerHour?: number;
    generateReply?: GenerateReply;
    quietMs?: number;
    maxWaitMs?: number;
    budgetTokens?: number;
  } = {},
) {
  const scope = opts.scope ?? `test-${randomUUID()}`;
  const demoName = `Demo-${scope.slice(-8)}`;
  const app = createRoomServer(pool, {
    demo: {
      name: demoName,
      systemPrompt: "test",
      generateReply: opts.generateReply ?? echo,
      perRoomPerHour: opts.perRoomPerHour,
      // Short waits keep tests fast; the real defaults (4 s, 15 s) are in demo-agent.ts.
      quietMs: opts.quietMs ?? 30,
      maxWaitMs: opts.maxWaitMs ?? 300,
      budgetTokens: opts.budgetTokens,
      log: () => {},
    },
    adminToken: ADMIN,
    settingsScope: scope,
  });
  servers.push(app);
  await app.ready;
  await new Promise<void>((resolve) => app.server.listen(0, resolve));
  const base = `http://localhost:${(app.server.address() as AddressInfo).port}`;
  return { app, base, scope, demoName };
}

async function admin(base: string, patch: object, token = ADMIN) {
  return fetch(`${base}/api/admin/settings`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
}

async function createRoom(base: string) {
  const { roomId } = (await (await fetch(`${base}/api/rooms`, { method: "POST" })).json()) as CreateRoomResponse;
  createdRooms.push(roomId);
  return roomId;
}

async function friendIn(base: string, roomId: string) {
  const socket = new WebSocket(`${base.replace("http", "ws")}/ws`);
  sockets.push(socket);
  const messages: ChatMessage[] = [];
  let joined = false;
  socket.on("message", (raw) => {
    const e = JSON.parse(raw.toString()) as ServerEvent;
    if (e.type === "joined") joined = true;
    if (e.type === "message") messages.push(e.message);
  });
  await new Promise<void>((resolve, reject) => {
    socket.once("open", () => resolve());
    socket.once("error", reject);
  });
  socket.send(JSON.stringify({ type: "join", roomId, displayName: "Mina" }));
  await waitFor(() => joined);
  return {
    say: (body: string) => socket.send(JSON.stringify({ type: "send", body })),
    sendFile: (body: string, name: string, text: string) =>
      socket.send(JSON.stringify({ type: "send", body, attachment: { name, text } })),
    agentReplies: () => messages.filter((m) => m.kind === "agent").map((m) => m.body),
    /** True once the server has stored and broadcast this message of mine. */
    stored: (body: string) => messages.some((m) => m.kind === "human" && m.body === body),
  };
}

async function waitFor(condition: () => boolean, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 25));
  }
}

const settle = (ms = 1_000) => new Promise((r) => setTimeout(r, ms));

describe("demo agent and owner switches", () => {
  it("is off by default: a fresh deploy never spends money, and the page is told it's resting", async () => {
    const { base } = await startServer();
    expect(await (await fetch(`${base}/api/status`)).json()).toEqual({ demoAgent: false });

    const roomId = await createRoom(base);
    const friend = await friendIn(base, roomId);
    friend.say("hello?");
    await settle();
    expect(friend.agentReplies()).toEqual([]);
  });

  it("only the owner can flip the switch; once on, it answers and states the limit once per room", async () => {
    const { base } = await startServer();
    expect((await admin(base, { demoAgent: true }, "wrong-password")).status).toBe(401);
    expect((await admin(base, { demoAgent: true })).status).toBe(200);
    expect(await (await fetch(`${base}/api/status`)).json()).toEqual({ demoAgent: true });

    const roomId = await createRoom(base);
    const friend = await friendIn(base, roomId);
    friend.say("hi");
    await waitFor(() => friend.agentReplies().length === 1);
    expect(friend.agentReplies()[0]).toBe(
      "echo: Mina: hi\n\n(Demo agent: I can reply up to 20 times an hour in this room.)",
    );

    friend.say("how are you?");
    await waitFor(() => friend.agentReplies().length === 2);
    expect(friend.agentReplies()[1]).toBe("echo: Mina: how are you?"); // note only once per room
  });

  it("keeps the switch through a server restart (Render can restart the free server any time)", async () => {
    const first = await startServer();
    await admin(first.base, { demoAgent: true });
    const restarted = await startServer({ scope: first.scope });
    expect(restarted.app.settings.get().demoAgent).toBe(true);
  });

  it("leaves a room when the owner's real agent joins, so two agents never answer each other", async () => {
    const { app, base, demoName } = await startServer();
    await admin(base, { demoAgent: true });
    const roomId = await createRoom(base);
    const friend = await friendIn(base, roomId);
    friend.say("one");
    await waitFor(() => friend.agentReplies().length === 1);

    // The same call the MCP join_room tool makes when the owner's agent connects.
    await app.rooms.joinAsAgent(roomId, REAL_AGENT);
    await waitFor(() => true);
    await settle(300);
    const present = (await app.rooms.agentsIn(roomId)).map((a) => a.displayName);
    expect(present).toEqual([REAL_AGENT]);
    expect(present).not.toContain(demoName);

    friend.say("two");
    await settle();
    await app.demo!.idle();
    expect(friend.agentReplies()).toHaveLength(1); // the demo agent stayed out
    await app.rooms.leaveAsAgent(roomId, REAL_AGENT);
  });

  it("with 'leave' switched off, stays and keeps answering people, but never answers an agent", async () => {
    const { app, base } = await startServer();
    await admin(base, { demoAgent: true, leaveOnRealAgent: false });
    const roomId = await createRoom(base);
    const friend = await friendIn(base, roomId);
    friend.say("one");
    await waitFor(() => friend.agentReplies().length === 1);

    const real = await app.rooms.joinAsAgent(roomId, REAL_AGENT);
    await app.rooms.postMessage(real, "hello from the real agent");
    await settle();
    await app.demo!.idle();
    // Only the real agent's own line was added: the demo agent didn't answer it.
    expect(friend.agentReplies()).toEqual([friend.agentReplies()[0], "hello from the real agent"]);

    friend.say("two");
    await waitFor(() => friend.agentReplies().some((r) => r === "echo: Mina: two"));
    await app.rooms.leaveAsAgent(roomId, REAL_AGENT);
  });

  it("stops at the per-room cap with a single notice, then stays quiet", async () => {
    const { app, base } = await startServer({ perRoomPerHour: 2 });
    await admin(base, { demoAgent: true });
    const roomId = await createRoom(base);
    const friend = await friendIn(base, roomId);

    for (const [i, text] of ["a", "b"].entries()) {
      friend.say(text);
      await waitFor(() => friend.agentReplies().length === i + 1);
    }
    friend.say("c");
    await waitFor(() => friend.agentReplies().length === 3);
    expect(friend.agentReplies()[2]).toContain("reached my limit of 2 replies an hour");

    friend.say("d");
    await settle();
    await app.demo!.idle();
    expect(friend.agentReplies()).toHaveLength(3); // no second notice, no reply
  });
});

describe("when to answer (ADR-0013 QST-WHEN-TO-ANSWER = D)", () => {
  /** A stand-in model that records what each call was shown. */
  function recordingModel(answer: (lastLine: string) => string = (l) => `echo: ${l}`) {
    const calls: string[] = [];
    const generateReply: GenerateReply = async (_system, conversation) => {
      const shown = conversation.map((t) => t.content).join("\n");
      calls.push(shown);
      return answer(shown.split("\n").at(-1)!);
    };
    return { calls, generateReply };
  }

  it("answers a quick burst of messages once, having read all of them", async () => {
    // Someone pasting a long text in two parts, or typing in short lines.
    const model = recordingModel();
    const { base } = await startServer({ generateReply: model.generateReply, quietMs: 800, maxWaitMs: 5_000 });
    await admin(base, { demoAgent: true });
    const friend = await friendIn(base, await createRoom(base));
    for (const part of ["here's my project brief, part 1", "part 2: the deadline is friday", "what should I do first?"]) {
      friend.say(part);
      await waitFor(() => friend.stored(part));
    }
    await waitFor(() => friend.agentReplies().length === 1);
    await settle(1_000);
    expect(friend.agentReplies()).toHaveLength(1); // one reply, not three
    expect(model.calls).toHaveLength(1);
    expect(model.calls[0]).toContain("part 1");
    expect(model.calls[0]).toContain("what should I do first?");
  });

  it("still answers a room that never goes quiet, after the longest wait", async () => {
    // 3XIA00's concern: in a fast room the agent must not wait forever for a pause.
    const { base } = await startServer({ quietMs: 1_000, maxWaitMs: 1_500 });
    await admin(base, { demoAgent: true });
    const friend = await friendIn(base, await createRoom(base));
    let answeredWhileTalking = false;
    for (let i = 0; i < 14; i++) {
      friend.say(`quick line ${i}`);
      await settle(250); // never 1 s of quiet
      if (friend.agentReplies().length > 0) answeredWhileTalking = true;
    }
    expect(answeredWhileTalking).toBe(true);
  });

  it("posts nothing when the model answers [no reply], and answers the next message normally", async () => {
    const model = recordingModel((last) => (last.includes("part 1 of 2") ? "[no reply]" : `echo: ${last}`));
    const { app, base } = await startServer({ generateReply: model.generateReply });
    await admin(base, { demoAgent: true });
    const friend = await friendIn(base, await createRoom(base));

    friend.say("part 1 of 2: my essay intro…");
    await waitFor(() => model.calls.length === 1);
    await app.demo!.idle();
    expect(friend.agentReplies()).toEqual([]);

    friend.say("part 2 of 2: and the conclusion. thoughts?");
    await waitFor(() => friend.agentReplies().length === 1);
    expect(model.calls[1]).toContain("part 1 of 2"); // the second call saw both parts
    expect(friend.agentReplies()[0]).toContain("echo: Mina: part 2 of 2");
  });
});

describe("reading budget and running summary (ADR-0013 QST-CONTEXT-RESEARCHED = B)", () => {
  /** A stand-in model that tells the summarizer's calls (SUMMARY_PROMPT) from reply calls. */
  function modelWithSummarizer(summarize: (input: string) => Promise<string>) {
    const replies: Array<{ system: string; shown: string }> = [];
    const summaries: string[] = [];
    const generateReply: GenerateReply = async (system, conversation) => {
      const shown = conversation.map((t) => t.content).join("\n");
      if (system === SUMMARY_PROMPT) {
        summaries.push(shown);
        return summarize(shown);
      }
      replies.push({ system, shown });
      return "ok";
    };
    return { replies, summaries, generateReply };
  }
  const page = (label: string) => `${label} ${"text ".repeat(700)}`; // about 900 tokens, under 4,000 characters

  it("folds what outgrows the budget into a summary it reads first, and doesn't redo it every turn", async () => {
    const model = modelWithSummarizer(async (input) =>
      input.includes("OLD") ? "SUMMARY: Mina shared the OLD page." : "SUMMARY: nothing new",
    );
    const { app, base } = await startServer({ generateReply: model.generateReply, budgetTokens: 1_500 });
    await admin(base, { demoAgent: true });
    const roomId = await createRoom(base);
    const friend = await friendIn(base, roomId);

    friend.say(page("OLD"));
    await waitFor(() => friend.agentReplies().length === 1);
    expect(model.summaries).toHaveLength(0); // still fits: nothing to fold

    friend.say(page("NEW")); // OLD + NEW no longer fit 1,500 tokens
    await waitFor(() => friend.agentReplies().length === 2);
    expect(model.summaries).toHaveLength(1);
    expect(model.summaries[0]).toContain("OLD");
    expect(model.replies[1]!.shown).toContain("NEW");
    expect(model.replies[1]!.shown).not.toContain("OLD"); // read as the summary instead:
    expect(model.replies[1]!.system).toContain("SUMMARY: Mina shared the OLD page.");
    expect((await app.rooms.summary(roomId)).text).toBe("SUMMARY: Mina shared the OLD page.");

    friend.say("and what was in the first one?"); // short: fits, no new folding
    await waitFor(() => friend.agentReplies().length === 3);
    expect(model.summaries).toHaveLength(1);
    expect(model.replies[2]!.system).toContain("SUMMARY: Mina shared the OLD page.");
  });

  it("still answers, reading by budget alone, when the summary call fails", async () => {
    const model = modelWithSummarizer(async () => {
      throw new Error("provider down");
    });
    const { base } = await startServer({ generateReply: model.generateReply, budgetTokens: 1_500 });
    await admin(base, { demoAgent: true });
    const friend = await friendIn(base, await createRoom(base));

    friend.say(page("OLD"));
    await waitFor(() => friend.agentReplies().length === 1);
    friend.say(page("NEW"));
    await waitFor(() => friend.agentReplies().length === 2);
    expect(model.replies[1]!.shown).toContain("NEW");
    expect(model.replies[1]!.shown).not.toContain("OLD"); // outside the budget, and no summary
    expect(model.replies[1]!.system).toBe("test");
  });
});

describe("reply depth (ADR-0013 QST-REPLY-DEPTH = C)", () => {
  it("thinks harder, with room for a longer answer, when given material; answers chat quickly", async () => {
    const asked: Array<ReplyOptions | undefined> = [];
    const model: GenerateReply = async (_system, _conversation, options) => {
      asked.push(options);
      return "ok";
    };
    const { base } = await startServer({ generateReply: model });
    await admin(base, { demoAgent: true });
    const friend = await friendIn(base, await createRoom(base));

    friend.say("hey, how's it going?");
    await waitFor(() => friend.agentReplies().length === 1);
    friend.say(`Here's my essay draft, what do you think? ${"It was a bright cold day in April. ".repeat(60)}`);
    await waitFor(() => friend.agentReplies().length === 2);

    expect(asked[0]).toEqual({ effort: "low", maxTokens: 2_000 });
    expect(asked[1]).toEqual({ effort: "medium", maxTokens: 4_000 });
  });

  it("reads an attached file and treats it as material, even when the typed message is short", async () => {
    // The professor's case: a long context sent as one file, with a short question.
    const calls: Array<{ shown: string; options?: ReplyOptions }> = [];
    const model: GenerateReply = async (_system, conversation, options) => {
      calls.push({ shown: conversation.map((t) => t.content).join("\n"), options });
      return "ok";
    };
    const { base } = await startServer({ generateReply: model });
    await admin(base, { demoAgent: true });
    const friend = await friendIn(base, await createRoom(base));

    const context = `Course: CIS 7000.\n${"Week notes: agents, harnesses, MCP. ".repeat(200)}\nKEY FACT: the demo is on Friday.`;
    friend.sendFile("what's the key fact?", "context.md", context);
    await waitFor(() => friend.agentReplies().length === 1);

    expect(calls[0]!.shown).toContain("[Attached file: context.md]");
    expect(calls[0]!.shown).toContain("KEY FACT: the demo is on Friday.");
    expect(calls[0]!.options).toEqual({ effort: "medium", maxTokens: 4_000 });
  });
});

describe("Regression tests", () => {
  it("answers a message sent while it was still writing the previous reply (the lost part 2)", async () => {
    // Bug (found 2026-12-11 while writing ADR-0013, after the professor split a long context
    // into two messages): a turn answered only if the room's newest message was a human's.
    // If part 2 arrived while the model was writing its reply to part 1, the reply was posted
    // after part 2, so the follow-up turn saw the agent's reply as newest and stopped. Part 2
    // was never answered. Fixed: the agent remembers the newest message each reply had read
    // (answeredThrough) and answers any human message after that.
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let calls = 0;
    const slowFirst: GenerateReply = async (system, conversation) => {
      if (++calls === 1) await gate; // the model is "still writing" its first reply
      return echo(system, conversation);
    };
    const { base } = await startServer({ generateReply: slowFirst });
    await admin(base, { demoAgent: true });
    const friend = await friendIn(base, await createRoom(base));

    friend.say("part 1");
    await waitFor(() => calls === 1);
    friend.say("part 2");
    await waitFor(() => friend.stored("part 2"));
    release();

    await waitFor(() => friend.agentReplies().length === 2);
    expect(friend.agentReplies()[1]).toBe("echo: Mina: part 2");
  });

  it("keeps the default cost caps when a setting is passed as undefined (cap silently off)", async () => {
    // Bug (found 2026-11-30 while building ADR-0009): defaults were applied as
    // `{ perRoomPerHour: 20, ...options }`. Passing `perRoomPerHour: undefined` (as any caller
    // forwarding an unset env var would) overwrote 20 with undefined: the limit notice read
    // "up to undefined times", and `count >= undefined` is always false, so the cap never
    // applied. Fixed by applying each default with `??`.
    const { base } = await startServer({ perRoomPerHour: undefined });
    const res = await fetch(`${base}/api/admin/settings`, { headers: { Authorization: `Bearer ${ADMIN}` } });
    const settings = (await res.json()) as { perRoomPerHour: number; perDay: number };
    expect(settings.perRoomPerHour).toBe(20);
    expect(settings.perDay).toBe(300);
  });
});
