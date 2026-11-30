// Integration tests for the demo agent and the owner's switches (ADR-0009): a real room
// server on the Neon dev branch, a friend in a real WebSocket, and a stand-in model that
// honors the GenerateReply contract ("echo: <last line it was shown>"), as in harness.test.ts.
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import type { GenerateReply } from "../agent/llm.ts";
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
async function startServer(opts: { scope?: string; perRoomPerHour?: number } = {}) {
  const scope = opts.scope ?? `test-${randomUUID()}`;
  const demoName = `Demo-${scope.slice(-8)}`;
  const app = createRoomServer(pool, {
    demo: { name: demoName, systemPrompt: "test", generateReply: echo, perRoomPerHour: opts.perRoomPerHour, log: () => {} },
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
    agentReplies: () => messages.filter((m) => m.kind === "agent").map((m) => m.body),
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

describe("Regression tests", () => {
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
