// RoomService: everything the platform knows about rooms, participants, and messages.
//
// The WebSocket layer (ws.ts) is one *subscriber* of the per-room "message" events emitted
// here. In M2 the MCP endpoint becomes a second subscriber — that is how a server-side
// notification reaches an agent's listener (ADR-0003 QST-AGENT-CONNECTION) without the
// WebSocket code knowing agents exist.
import { randomBytes, randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import type pg from "pg";
import {
  ATTACHMENT_EXTENSIONS,
  MAX_ATTACHMENT_LENGTH,
  MAX_ATTACHMENT_NAME_LENGTH,
  MAX_DISPLAY_NAME_LENGTH,
  MAX_MESSAGE_LENGTH,
  type Attachment,
  type ChatMessage,
  type Participant,
  type ParticipantKind,
} from "../shared/protocol.ts";

/** A user-facing problem (bad input, unknown room) — safe to show to the client. */
export class RoomError extends Error {}

/**
 * An attached file must be a .txt or .md file of plain text within the size limit (ADR-0013).
 * Checked here, not only on the page: anyone can send the server whatever they like.
 */
function checkAttachment(a: Attachment): void {
  const name = a.name.trim();
  if (!name || name.length > MAX_ATTACHMENT_NAME_LENGTH) throw new RoomError("That file name won't work.");
  if (!ATTACHMENT_EXTENSIONS.some((ext) => name.toLowerCase().endsWith(ext))) {
    throw new RoomError("Only .txt and .md files can be attached.");
  }
  if (!a.text.trim()) throw new RoomError("That file is empty.");
  if (a.text.length > MAX_ATTACHMENT_LENGTH) {
    throw new RoomError(`Files can be at most ${MAX_ATTACHMENT_LENGTH.toLocaleString("en-US")} characters.`);
  }
  // Postgres text can't hold NUL bytes; they only appear in binary files renamed to .txt.
  if (a.text.includes("\u0000")) throw new RoomError("That file doesn't look like plain text.");
}

/** Shown for a link whose room never existed or was deleted by expiry (ADR-0010). */
export const ROOM_GONE = "This room has expired or doesn't exist.";

type MessageListener = (message: ChatMessage) => void;

export class RoomService {
  readonly #pool: pg.Pool;
  readonly #events = new EventEmitter();

  constructor(pool: pg.Pool) {
    this.#pool = pool;
    // Every open browser tab adds one listener per room; that is expected, not a leak.
    this.#events.setMaxListeners(0);
  }

  /** Create a room whose id is an unguessable 128-bit token: the link *is* the access. */
  async createRoom(): Promise<string> {
    const id = randomBytes(16).toString("base64url");
    await this.#pool.query("INSERT INTO rooms (id) VALUES ($1)", [id]);
    return id;
  }

  async addParticipant(
    roomId: string,
    kind: ParticipantKind,
    displayName: string,
  ): Promise<Participant> {
    const name = displayName.trim();
    if (!name) throw new RoomError("Please choose a name.");
    if (name.length > MAX_DISPLAY_NAME_LENGTH) {
      throw new RoomError(`Names can be at most ${MAX_DISPLAY_NAME_LENGTH} characters.`);
    }
    const id = randomUUID();
    try {
      await this.#pool.query(
        "INSERT INTO participants (id, room_id, kind, display_name) VALUES ($1, $2, $3, $4)",
        [id, roomId, kind, name],
      );
    } catch (err) {
      // 23503 = foreign_key_violation: the room id doesn't exist.
      if ((err as { code?: string }).code === "23503") throw new RoomError(ROOM_GONE);
      throw err;
    }
    return { id, roomId, kind, displayName: name };
  }

  /**
   * Resume an existing human participant (ADR-0008): a page that reconnects, or a visitor who
   * comes back to the room, continues as the same person instead of joining twice. Only a
   * human participant of *this* room can be resumed; anything else returns null.
   */
  async resumeHuman(roomId: string, participantId: string): Promise<Participant | null> {
    const { rows } = await this.#pool.query<{ display_name: string }>(
      "SELECT display_name FROM participants WHERE id = $1 AND room_id = $2 AND kind = 'human'",
      [participantId, roomId],
    );
    const row = rows[0];
    return row ? { id: participantId, roomId, kind: "human", displayName: row.display_name } : null;
  }

  /** Store a message and notify every subscriber of its room. */
  async postMessage(participant: Participant, body: string, attachment?: Attachment): Promise<ChatMessage> {
    const text = body.trim();
    if (!text && !attachment) throw new RoomError("Messages can't be empty.");
    if (text.length > MAX_MESSAGE_LENGTH) {
      throw new RoomError(`Messages can be at most ${MAX_MESSAGE_LENGTH} characters.`);
    }
    if (attachment) checkAttachment(attachment);
    const { rows } = await this.#pool.query<{ id: string; created_at: Date }>(
      `INSERT INTO messages (room_id, participant_id, body, attachment_name, attachment_text)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, created_at`,
      [participant.roomId, participant.id, text, attachment?.name ?? null, attachment?.text ?? null],
    );
    const row = rows[0]!;
    const message: ChatMessage = {
      id: String(row.id),
      roomId: participant.roomId,
      participantId: participant.id,
      displayName: participant.displayName,
      kind: participant.kind,
      body: text,
      ...(attachment && { attachment: { name: attachment.name, text: attachment.text } }),
      createdAt: row.created_at.toISOString(),
    };
    this.#events.emit(`message:${participant.roomId}`, message);
    this.#events.emit("message", message);
    return message;
  }

  /**
   * The room's messages, oldest first: the most recent `limit` of them, or, with `afterId`,
   * those newer than that message id. "Everything after the last id I saw" is how an agent
   * catches up after a notification, or after missing some while disconnected (ADR-0005).
   */
  async history(roomId: string, limit = 200, afterId?: string): Promise<ChatMessage[]> {
    const { rows } = await this.#pool.query<{
      id: string;
      participant_id: string;
      display_name: string;
      kind: ParticipantKind;
      body: string;
      attachment_name: string | null;
      attachment_text: string | null;
      created_at: Date;
    }>(
      `SELECT * FROM (
         SELECT m.id, m.participant_id, p.display_name, p.kind, m.body,
                m.attachment_name, m.attachment_text, m.created_at
         FROM messages m JOIN participants p ON p.id = m.participant_id
         WHERE m.room_id = $1 AND ($3::bigint IS NULL OR m.id > $3::bigint)
         ORDER BY m.id DESC
         LIMIT $2
       ) recent ORDER BY id ASC`,
      [roomId, limit, afterId ?? null],
    );
    return rows.map((r) => ({
      id: String(r.id),
      roomId,
      participantId: r.participant_id,
      displayName: r.display_name,
      kind: r.kind,
      body: r.body,
      ...(r.attachment_name !== null && { attachment: { name: r.attachment_name, text: r.attachment_text ?? "" } }),
      createdAt: r.created_at.toISOString(),
    }));
  }

  /** The room's running summary (ADR-0013), and the newest message id folded into it. */
  async summary(roomId: string): Promise<{ text: string | null; through: string | null }> {
    const { rows } = await this.#pool.query<{ summary: string | null; summary_through: string | null }>(
      "SELECT summary, summary_through FROM rooms WHERE id = $1",
      [roomId],
    );
    return { text: rows[0]?.summary ?? null, through: rows[0]?.summary_through ?? null };
  }

  async setSummary(roomId: string, text: string, through: string): Promise<void> {
    await this.#pool.query("UPDATE rooms SET summary = $2, summary_through = $3 WHERE id = $1", [roomId, text, through]);
  }

  // ---- agents (ADR-0005) ---------------------------------------------------------------
  // Phase 1 has one agent, identified by its configured name; it's in at most one room.
  // Its membership lives in the participants table (left_at IS NULL = present), so it
  // survives server restarts and agent reconnects.

  /** The room this agent is currently in, if any. */
  async agentPresence(agentName: string): Promise<Participant | null> {
    const { rows } = await this.#pool.query<{ id: string; room_id: string }>(
      `SELECT id, room_id FROM participants
       WHERE kind = 'agent' AND display_name = $1 AND left_at IS NULL
       ORDER BY created_at DESC LIMIT 1`,
      [agentName],
    );
    const row = rows[0];
    return row ? { id: row.id, roomId: row.room_id, kind: "agent", displayName: agentName } : null;
  }

  /**
   * Put the agent in a room. Re-joining its current room returns the same participant (so a
   * reconnecting agent doesn't appear twice); joining a different room is refused while it's
   * still in one (phase-1 rule: one agent, one room).
   */
  async joinAsAgent(roomId: string, agentName: string): Promise<Participant> {
    const present = await this.agentPresence(agentName);
    if (present?.roomId === roomId) {
      this.#events.emit("agentJoined", present);
      return present;
    }
    if (present) {
      throw new RoomError(
        `Already in room ${present.roomId}. Call leave_room first (one agent, one room in phase 1).`,
      );
    }
    // Coming back to a room it left earlier: reuse that participant, so its old messages
    // still count as its own.
    const { rows } = await this.#pool.query<{ id: string }>(
      `UPDATE participants SET left_at = NULL
       WHERE id = (SELECT id FROM participants
                   WHERE room_id = $1 AND kind = 'agent' AND display_name = $2
                   ORDER BY created_at DESC LIMIT 1)
       RETURNING id`,
      [roomId, agentName],
    );
    const id = rows[0]?.id;
    const joined: Participant = id
      ? { id, roomId, kind: "agent", displayName: agentName }
      : await this.addParticipant(roomId, "agent", agentName);
    // ADR-0009: the demo agent leaves a room when a real (MCP) agent joins it.
    this.#events.emit("agentJoined", joined);
    return joined;
  }

  // ---- demo agent support (ADR-0009) ---------------------------------------------------

  /** Agents currently present in a room (left_at IS NULL). */
  async agentsIn(roomId: string): Promise<Participant[]> {
    const { rows } = await this.#pool.query<{ id: string; display_name: string }>(
      `SELECT id, display_name FROM participants
       WHERE room_id = $1 AND kind = 'agent' AND left_at IS NULL`,
      [roomId],
    );
    return rows.map((r) => ({ id: r.id, roomId, kind: "agent", displayName: r.display_name }));
  }

  /** Add an agent participant without the one-room rule (the demo agent is in many rooms). */
  async addAgentToRoom(roomId: string, agentName: string): Promise<Participant> {
    return this.addParticipant(roomId, "agent", agentName);
  }

  /** Mark a participant as having left its room. */
  async markLeft(participantId: string): Promise<void> {
    await this.#pool.query("UPDATE participants SET left_at = now() WHERE id = $1", [participantId]);
  }

  /** Messages posted under an agent name since a time, in one room or (roomId null) everywhere. */
  async countAgentMessages(agentName: string, since: Date, roomId: string | null = null): Promise<number> {
    const { rows } = await this.#pool.query<{ n: number }>(
      `SELECT count(*)::int AS n
       FROM messages m JOIN participants p ON p.id = m.participant_id
       WHERE p.kind = 'agent' AND p.display_name = $1 AND m.created_at >= $2
         AND ($3::text IS NULL OR m.room_id = $3)`,
      [agentName, since, roomId],
    );
    return rows[0]?.n ?? 0;
  }

  // ---- room expiry (ADR-0010) ----------------------------------------------------------

  /** Has this room been marked "never expires" by its people? */
  async isKept(roomId: string): Promise<boolean> {
    const { rows } = await this.#pool.query<{ keep_forever: boolean }>(
      "SELECT keep_forever FROM rooms WHERE id = $1",
      [roomId],
    );
    return rows[0]?.keep_forever ?? false;
  }

  /** Mark or unmark a room as "never expires", and tell everyone in it. */
  async setKept(roomId: string, keep: boolean): Promise<void> {
    await this.#pool.query("UPDATE rooms SET keep_forever = $2 WHERE id = $1", [roomId, keep]);
    this.#events.emit(`kept:${roomId}`, keep);
  }

  /** Subscribe to a room's "never expires" flag changing. Returns the unsubscribe function. */
  onKeptChanged(roomId: string, listener: (keep: boolean) => void): () => void {
    const event = `kept:${roomId}`;
    this.#events.on(event, listener);
    return () => this.#events.off(event, listener);
  }

  /**
   * Delete every room with no message for `days` days (counting from creation if it never had
   * one), except rooms marked "never expires". Participants and messages go with it (ON
   * DELETE CASCADE). Returns how many rooms were deleted.
   */
  async deleteExpiredRooms(days: number): Promise<number> {
    const { rowCount } = await this.#pool.query(
      `DELETE FROM rooms r
       WHERE NOT r.keep_forever
         AND COALESCE((SELECT max(m.created_at) FROM messages m WHERE m.room_id = r.id), r.created_at)
             < now() - make_interval(days => $1)`,
      [days],
    );
    return rowCount ?? 0;
  }

  async countRooms(): Promise<number> {
    const { rows } = await this.#pool.query<{ n: number }>("SELECT count(*)::int AS n FROM rooms");
    return rows[0]?.n ?? 0;
  }

  /** Subscribe to every new message in every room. Returns the unsubscribe function. */
  onAnyMessage(listener: MessageListener): () => void {
    this.#events.on("message", listener);
    return () => this.#events.off("message", listener);
  }

  /** Subscribe to agents joining rooms over MCP. Returns the unsubscribe function. */
  onAgentJoined(listener: (agent: Participant) => void): () => void {
    this.#events.on("agentJoined", listener);
    return () => this.#events.off("agentJoined", listener);
  }

  /** Take the agent out of a room. Returns false if it wasn't there. */
  async leaveAsAgent(roomId: string, agentName: string): Promise<boolean> {
    const { rowCount } = await this.#pool.query(
      `UPDATE participants SET left_at = now()
       WHERE room_id = $1 AND kind = 'agent' AND display_name = $2 AND left_at IS NULL`,
      [roomId, agentName],
    );
    return (rowCount ?? 0) > 0;
  }

  /** Subscribe to new messages in one room. Returns the unsubscribe function. */
  onMessage(roomId: string, listener: MessageListener): () => void {
    const event = `message:${roomId}`;
    this.#events.on(event, listener);
    return () => this.#events.off(event, listener);
  }
}
