// Integration tests for room expiry (ADR-0010) against a real server on the Neon dev branch.
// Rooms are "aged" by backdating their timestamps in the database, the only way to test
// "30 days without messages" without waiting 30 days. The cleanup deletes every expired room
// in the dev database, which is fine there (test and local-dev data only).
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import type { CleanupResponse, CreateRoomResponse, RoomExpiry, ServerEvent } from "../shared/protocol.ts";
import { createRoomServer, type RoomServer } from "./app.ts";
import { createPool, loadEnv, migrate } from "./db.ts";

const ADMIN = `admin-${randomUUID()}`;
let pool: pg.Pool;
let app: RoomServer;
let base: string;
const sockets: WebSocket[] = [];
const createdRooms: string[] = [];

beforeAll(async () => {
  loadEnv();
  if (!process.env.DEV_BRANCH) {
    throw new Error("Tests need DEV_BRANCH (the Neon dev branch) in .env; refusing to use DATABASE_URL.");
  }
  pool = createPool(process.env.DEV_BRANCH);
  await migrate(pool);
  app = createRoomServer(pool, { adminToken: ADMIN, settingsScope: `test-${randomUUID()}` });
  await app.ready;
  await new Promise<void>((resolve) => app.server.listen(0, resolve));
  base = `http://localhost:${(app.server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  for (const s of sockets.splice(0)) s.close();
  await app.settings.update({ roomExpiryDays: 30 });
});

afterAll(async () => {
  await app?.close();
  if (createdRooms.length) await pool.query("DELETE FROM rooms WHERE id = ANY($1)", [createdRooms]);
  await pool.query("DELETE FROM settings WHERE key LIKE 'test-%'");
  await pool?.end();
});

async function createRoom(): Promise<string> {
  const { roomId } = (await (await fetch(`${base}/api/rooms`, { method: "POST" })).json()) as CreateRoomResponse;
  createdRooms.push(roomId);
  return roomId;
}

/** Make a room look `days` days old: created then, with its one message posted then. */
async function ageRoom(roomId: string, days: number, withMessage = true) {
  const at = new Date(Date.now() - days * 24 * 60 * 60_000);
  await pool.query("UPDATE rooms SET created_at = $2 WHERE id = $1", [roomId, at]);
  if (withMessage) {
    const p = await app.rooms.addParticipant(roomId, "human", "Old Friend");
    await app.rooms.postMessage(p, "an old message");
    await pool.query("UPDATE messages SET created_at = $2 WHERE room_id = $1", [roomId, at]);
    await pool.query("UPDATE participants SET created_at = $2 WHERE room_id = $1", [roomId, at]);
  }
}

async function cleanUpNow(): Promise<number> {
  const res = await fetch(`${base}/api/admin/cleanup`, {
    method: "POST",
    headers: { Authorization: `Bearer ${ADMIN}` },
  });
  expect(res.status).toBe(200);
  return ((await res.json()) as CleanupResponse).deleted;
}

async function exists(roomId: string): Promise<boolean> {
  const { rows } = await pool.query("SELECT 1 FROM rooms WHERE id = $1", [roomId]);
  return rows.length === 1;
}

async function visitor(roomId: string, name: string) {
  const socket = new WebSocket(`${base.replace("http", "ws")}/ws`);
  sockets.push(socket);
  const events: ServerEvent[] = [];
  socket.on("message", (raw) => events.push(JSON.parse(raw.toString()) as ServerEvent));
  await new Promise<void>((resolve, reject) => {
    socket.once("open", () => resolve());
    socket.once("error", reject);
  });
  socket.send(JSON.stringify({ type: "join", roomId, displayName: name }));
  await waitFor(() => events.some((e) => e.type === "joined" || e.type === "error"));
  return {
    socket,
    events,
    joinedExpiry: () =>
      events.flatMap((e) => (e.type === "joined" ? [e.expiry] : []))[0] as RoomExpiry | undefined,
    latestExpiry: () => events.flatMap((e) => (e.type === "expiry" ? [e.expiry] : [])).at(-1),
  };
}

async function waitFor(condition: () => boolean, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 25));
  }
}

describe("room expiry", () => {
  it("deletes a room idle past the limit, with its messages, and keeps rooms still in use", async () => {
    const [idle, active, oldButBusy] = [await createRoom(), await createRoom(), await createRoom()];
    await ageRoom(idle, 40);
    await ageRoom(active, 2);
    // Created long ago, but someone wrote yesterday: the clock counts from the last message.
    await ageRoom(oldButBusy, 40);
    const p = await app.rooms.addParticipant(oldButBusy, "human", "Still Here");
    await app.rooms.postMessage(p, "still chatting");

    expect(await cleanUpNow()).toBeGreaterThanOrEqual(1);
    expect(await exists(idle)).toBe(false);
    const { rows } = await pool.query("SELECT count(*)::int AS n FROM messages WHERE room_id = $1", [idle]);
    expect(rows[0].n).toBe(0); // messages went with it
    expect(await exists(active)).toBe(true);
    expect(await exists(oldButBusy)).toBe(true);
  });

  it("deletes an old room that never had a message, counting from its creation", async () => {
    const empty = await createRoom();
    await ageRoom(empty, 40, false);
    await cleanUpNow();
    expect(await exists(empty)).toBe(false);
  });

  it("deletes nothing when the owner sets expiry to Never", async () => {
    const idle = await createRoom();
    await ageRoom(idle, 400);
    const res = await fetch(`${base}/api/admin/settings`, {
      method: "POST",
      headers: { Authorization: `Bearer ${ADMIN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ roomExpiryDays: null }),
    });
    expect(res.status).toBe(200);
    expect(await cleanUpNow()).toBe(0);
    expect(await exists(idle)).toBe(true);
  });

  it("lets anyone in the room keep it forever; everyone sees it; cleanup skips it", async () => {
    const roomId = await createRoom();
    const a = await visitor(roomId, "Mina");
    const b = await visitor(roomId, "Jo");
    expect(a.joinedExpiry()).toEqual({ expiryDays: 30, keepForever: false });

    a.socket.send(JSON.stringify({ type: "setKeep", keep: true }));
    await waitFor(() => b.latestExpiry()?.keepForever === true); // the other tab updates live
    await waitFor(() => a.latestExpiry()?.keepForever === true);

    await ageRoom(roomId, 400);
    await cleanUpNow();
    expect(await exists(roomId)).toBe(true);

    // Undo: back to normal expiry, and the aged room is cleaned up.
    b.socket.send(JSON.stringify({ type: "setKeep", keep: false }));
    await waitFor(() => a.latestExpiry()?.keepForever === false);
    await cleanUpNow();
    expect(await exists(roomId)).toBe(false);
  });

  it("tells a visitor opening an expired room's link that it has expired", async () => {
    const roomId = await createRoom();
    await ageRoom(roomId, 40);
    await cleanUpNow();
    const late = await visitor(roomId, "Late");
    expect(late.events.find((e) => e.type === "error")).toEqual({
      type: "error",
      error: "This room has expired or doesn't exist.",
    });
  });
});
