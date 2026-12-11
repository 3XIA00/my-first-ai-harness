// Integration tests for the room server: a real HTTP + WebSocket server on a random port,
// real `ws` clients, and the real Postgres in DEV_BRANCH — the Neon `dev` branch
// (ADR-0004 QST-TEST-DB = B). Every room a test creates is deleted afterwards.
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import type pg from "pg";
import type { ClientEvent, CreateRoomResponse, ServerEvent } from "../shared/protocol.ts";
import { createRoomServer, type RoomServer } from "./app.ts";
import { createPool, loadEnv, migrate } from "./db.ts";

/** Stands in for https://3xia00.github.io, the GitHub Pages site (ADR-0007). */
const PAGES_ORIGIN = "https://pages.example";

let pool: pg.Pool;
let app: RoomServer;
let baseUrl: string;
const createdRooms: string[] = [];

beforeAll(async () => {
  loadEnv();
  // Tests write rows, so they must never fall back to DATABASE_URL (the main branch, where
  // friends' real chats will live from M4 on).
  if (!process.env.DEV_BRANCH) {
    throw new Error("Tests need DEV_BRANCH (the Neon dev branch) in .env; refusing to use DATABASE_URL.");
  }
  pool = createPool(process.env.DEV_BRANCH);
  await migrate(pool);
  app = createRoomServer(pool, { allowedOrigins: [PAGES_ORIGIN] });
  await new Promise<void>((resolve) => app.server.listen(0, resolve));
  baseUrl = `localhost:${(app.server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await app?.close();
  if (createdRooms.length) {
    await pool.query("DELETE FROM rooms WHERE id = ANY($1)", [createdRooms]);
  }
  await pool?.end();
});

async function createRoom(): Promise<string> {
  const res = await fetch(`http://${baseUrl}/api/rooms`, { method: "POST" });
  expect(res.status).toBe(201);
  const { roomId } = (await res.json()) as CreateRoomResponse;
  createdRooms.push(roomId);
  return roomId;
}

/** A browser-tab stand-in: sends ClientEvents, lets the test await specific ServerEvents. */
class TestClient {
  readonly #socket: WebSocket;
  readonly #received: ServerEvent[] = [];
  readonly #waiters: Array<() => void> = [];

  private constructor(socket: WebSocket) {
    this.#socket = socket;
    socket.on("message", (raw) => {
      this.#received.push(JSON.parse(raw.toString()) as ServerEvent);
      for (const wake of this.#waiters.splice(0)) wake();
    });
  }

  static async connect(): Promise<TestClient> {
    const socket = new WebSocket(`ws://${baseUrl}/ws`);
    await new Promise<void>((resolve, reject) => {
      socket.once("open", () => resolve());
      socket.once("error", reject);
    });
    return new TestClient(socket);
  }

  send(event: ClientEvent) {
    this.#socket.send(JSON.stringify(event));
  }

  /** Wait for (and consume) the next received event of the given type. */
  async next<T extends ServerEvent["type"]>(
    type: T,
    timeoutMs = 10_000,
  ): Promise<Extract<ServerEvent, { type: T }>> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const i = this.#received.findIndex((e) => e.type === type);
      if (i >= 0) return this.#received.splice(i, 1)[0] as Extract<ServerEvent, { type: T }>;
      const left = deadline - Date.now();
      if (left <= 0) throw new Error(`timed out waiting for "${type}"`);
      await new Promise<void>((resolve) => {
        this.#waiters.push(resolve);
        setTimeout(resolve, left);
      });
    }
  }

  /** Everything received so far that hasn't been consumed by next(). */
  pending(): ServerEvent[] {
    return [...this.#received];
  }

  close() {
    this.#socket.close();
  }
}

async function join(roomId: string, displayName: string) {
  const client = await TestClient.connect();
  client.send({ type: "join", roomId, displayName });
  const joined = await client.next("joined");
  return { client, joined };
}

describe("room server", () => {
  it("delivers a message to everyone in the room, stores it, and shows it to later joiners", async () => {
    const roomId = await createRoom();
    const alice = await join(roomId, "Alice");
    const bob = await join(roomId, "Bob");

    alice.client.send({ type: "send", body: "hi Bob!" });

    const atBob = await bob.client.next("message");
    expect(atBob.message).toMatchObject({
      body: "hi Bob!",
      displayName: "Alice",
      kind: "human",
      participantId: alice.joined.participant.id,
    });
    // The sender sees their own message come back too — that's how their UI shows it.
    expect((await alice.client.next("message")).message.id).toBe(atBob.message.id);

    // Someone opening the link later sees the conversation so far.
    const carol = await join(roomId, "Carol");
    expect(carol.joined.history.map((m) => m.body)).toEqual(["hi Bob!"]);

    for (const c of [alice, bob, carol]) c.client.close();
  });

  it("keeps rooms private: a message in one room never reaches another room", async () => {
    // Phase 1 gives each friend their own 1:1 room with the agent (ADR-0003); a leak
    // between rooms would show one friend another friend's private conversation.
    const [roomA, roomB] = [await createRoom(), await createRoom()];
    const alice = await join(roomA, "Alice");
    const bob = await join(roomB, "Bob");

    alice.client.send({ type: "send", body: "for room A only" });
    await alice.client.next("message"); // delivered and stored in room A

    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(bob.client.pending()).toEqual([]);
    const late = await join(roomB, "Late");
    expect(late.joined.history).toEqual([]);

    for (const c of [alice, bob, late]) c.client.close();
  });

  it("accepts a message sent right behind `join`, without waiting for `joined`", async () => {
    // M3's agent client may pipeline join + send. Events from one socket are handled in
    // order, so the send must wait for the join instead of failing as "not joined".
    const roomId = await createRoom();
    const client = await TestClient.connect();
    client.send({ type: "join", roomId, displayName: "Eager" });
    client.send({ type: "send", body: "first words" });

    await client.next("joined");
    expect((await client.next("message")).message.body).toBe("first words");
    expect(client.pending().filter((e) => e.type === "error")).toEqual([]);
    client.close();
  });

  it("tells a visitor with a wrong or expired link that the room is gone", async () => {
    const client = await TestClient.connect();
    client.send({ type: "join", roomId: "no-such-room", displayName: "Lost" });
    expect((await client.next("error")).error).toBe("This room has expired or doesn't exist.");
    client.close();
  });
});

describe("attached files (ADR-0013 QST-LONG-INPUT = B)", () => {
  it("delivers a .md file with the message, beyond the 4,000-character typing limit, and keeps it for later joiners", async () => {
    const roomId = await createRoom();
    const alice = await join(roomId, "Alice");
    const brief = `# Project brief\n\n${"We are building a chat room. ".repeat(500)}`; // ~14,000 characters
    alice.client.send({ type: "send", body: "here's the brief", attachment: { name: "brief.md", text: brief } });

    const sent = (await alice.client.next("message")).message;
    expect(sent.body).toBe("here's the brief");
    expect(sent.attachment).toEqual({ name: "brief.md", text: brief });

    const bob = await join(roomId, "Bob");
    expect(bob.joined.history.at(-1)?.attachment).toEqual({ name: "brief.md", text: brief });

    // A file alone, with no typed text, is a message too.
    alice.client.send({ type: "send", body: "", attachment: { name: "notes.txt", text: "just the file" } });
    expect((await alice.client.next("message")).message.attachment?.name).toBe("notes.txt");
    for (const c of [alice, bob]) c.client.close();
  });

  it("refuses what isn't a small plain-text file, whatever the page allowed", async () => {
    // The page checks too, but anyone can send the server anything.
    const roomId = await createRoom();
    const alice = await join(roomId, "Alice");
    const tries: Array<[{ name: string; text: string }, string]> = [
      [{ name: "report.pdf", text: "%PDF-1.7" }, "Only .txt and .md files can be attached."],
      [{ name: "huge.txt", text: "x".repeat(100_001) }, "Files can be at most 100,000 characters."],
      [{ name: "photo.txt", text: "\u0000\u0001binary" }, "That file doesn't look like plain text."],
      [{ name: "empty.md", text: "  \n" }, "That file is empty."],
    ];
    for (const [attachment, error] of tries) {
      alice.client.send({ type: "send", body: "look", attachment });
      expect((await alice.client.next("error")).error).toBe(error);
    }
    const count = await pool.query("SELECT count(*)::int AS n FROM messages WHERE room_id = $1", [roomId]);
    expect(count.rows[0].n).toBe(0);
    alice.client.close();
  });
});

describe("resuming an identity (ADR-0008)", () => {
  it("continues as the same participant when a page rejoins with its id, without adding a row", async () => {
    const roomId = await createRoom();
    const first = await TestClient.connect();
    first.send({ type: "join", roomId, displayName: "Mina" });
    const { participant } = await first.next("joined");
    first.close();

    const again = await TestClient.connect();
    again.send({ type: "join", roomId, displayName: "Mina", participantId: participant.id });
    expect((await again.next("joined")).participant.id).toBe(participant.id);
    const { rows } = await pool.query("SELECT count(*)::int AS n FROM participants WHERE room_id = $1", [roomId]);
    expect(rows[0].n).toBe(1);
    again.close();
  });

  it("won't let an id from another room take over anyone: it becomes a new participant", async () => {
    // Participant ids are as secret as room links, but a page must still never be able to
    // become someone in a room that id doesn't belong to.
    const [roomA, roomB] = [await createRoom(), await createRoom()];
    const inA = await TestClient.connect();
    inA.send({ type: "join", roomId: roomA, displayName: "Mina" });
    const { participant } = await inA.next("joined");

    const inB = await TestClient.connect();
    inB.send({ type: "join", roomId: roomB, displayName: "Stranger", participantId: participant.id });
    const joined = await inB.next("joined");
    expect(joined.participant.id).not.toBe(participant.id);
    expect(joined.participant.displayName).toBe("Stranger");
    inA.close();
    inB.close();
  });
});

describe("cross-origin use (ADR-0007: page on GitHub Pages, server on Render)", () => {
  it("lets the Pages site create a room and read the answer", async () => {
    const res = await fetch(`http://${baseUrl}/api/rooms`, {
      method: "POST",
      headers: { Origin: PAGES_ORIGIN },
    });
    expect(res.status).toBe(201);
    // Without this header the browser would hide the response from the page.
    expect(res.headers.get("access-control-allow-origin")).toBe(PAGES_ORIGIN);
    createdRooms.push(((await res.json()) as CreateRoomResponse).roomId);
  });

  it("refuses other websites outright, so they can't even create junk rooms", async () => {
    // CORS alone would only hide the answer from the foreign page; the room would still be
    // created. Seen in M4's manual check before this was fixed.
    const res = await fetch(`http://${baseUrl}/api/rooms`, {
      method: "POST",
      headers: { Origin: "https://evil.example" },
    });
    expect(res.status).toBe(403);
  });

  it("accepts chat connections from the Pages site and refuses other sites' pages", async () => {
    // Browsers send Origin on WebSockets but don't enforce CORS for them; the server must.
    const roomId = await createRoom();
    const fromPages = new WebSocket(`ws://${baseUrl}/ws`, { origin: PAGES_ORIGIN });
    await new Promise<void>((resolve, reject) => {
      fromPages.once("open", () => resolve());
      fromPages.once("error", reject);
    });
    fromPages.send(JSON.stringify({ type: "join", roomId, displayName: "Friend" }));
    await new Promise<void>((resolve) => fromPages.once("message", () => resolve()));
    fromPages.close();

    const fromElsewhere = new WebSocket(`ws://${baseUrl}/ws`, { origin: "https://evil.example" });
    const status = await new Promise<number>((resolve) => {
      fromElsewhere.once("unexpected-response", (_req, res) => resolve(res.statusCode ?? 0));
      fromElsewhere.once("open", () => resolve(101));
    });
    expect(status).toBe(401);
  });
});
