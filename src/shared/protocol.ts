// The one definition of what a room, a participant, and a message look like, and of every
// message the browser and the room server exchange over the WebSocket. Both src/server and
// src/client import this file, so a change to a shape here is a compile error everywhere it
// breaks (ADR-0002 QST-CAN-WE-USE-TYPESCRIPT--J).

/** Humans and agents are the same kind of thing in a room (ADR-0003 Consequences). */
export type ParticipantKind = "human" | "agent";

export interface Participant {
  id: string;
  roomId: string;
  kind: ParticipantKind;
  displayName: string;
}

export interface ChatMessage {
  id: string;
  roomId: string;
  participantId: string;
  /** Copied onto each message so a client can render it without a separate lookup. */
  displayName: string;
  kind: ParticipantKind;
  body: string;
  /** A .txt or .md file sent with the message (ADR-0013); absent on most messages. */
  attachment?: Attachment;
  /** ISO-8601 timestamp, set by the server. */
  createdAt: string;
}

/** What a person may type in one message (ADR-0013: kept at 4,000; longer text goes in a file). */
export const MAX_MESSAGE_LENGTH = 4000;

/** A text file attached to a message (ADR-0013 QST-LONG-INPUT = B), not counted in the 4,000. */
export interface Attachment {
  name: string;
  text: string;
}
export const MAX_ATTACHMENT_LENGTH = 100_000;
export const MAX_ATTACHMENT_NAME_LENGTH = 120;
export const ATTACHMENT_EXTENSIONS = [".txt", ".md"];
export const MAX_DISPLAY_NAME_LENGTH = 40;

// ---- browser → server -------------------------------------------------------------------

export type ClientEvent =
  /**
   * `participantId` resumes an earlier identity in this room (ADR-0008): after a reconnect,
   * or when a visitor chooses "Continue as …". Unknown or foreign ids fall back to a new
   * participant named `displayName`.
   */
  | { type: "join"; roomId: string; displayName: string; participantId?: string }
  | { type: "send"; body: string; attachment?: Attachment }
  /** Mark this room "never expires", or undo it (ADR-0010). */
  | { type: "setKeep"; keep: boolean };

// ---- server → browser -------------------------------------------------------------------

/** A room's expiry state as the page shows it (ADR-0010). */
export interface RoomExpiry {
  /** The site-wide setting: rooms expire after this many idle days; null = never. */
  expiryDays: number | null;
  /** Did someone in this room choose "never expires"? */
  keepForever: boolean;
}

export type ServerEvent =
  | {
      type: "joined";
      participant: Participant;
      history: ChatMessage[];
      expiry: RoomExpiry;
      /** Is the server's demo agent answering right now? (ADR-0009) */
      demoAgent: boolean;
    }
  | { type: "message"; message: ChatMessage }
  /** Someone in the room changed its "never expires" choice, or the owner changed expiry. */
  | { type: "expiry"; expiry: RoomExpiry }
  /** The owner switched the demo agent on or off (pushed to every open room). */
  | { type: "status"; demoAgent: boolean }
  | { type: "error"; error: string };

// ---- HTTP -------------------------------------------------------------------------------

/** Response of `POST /api/rooms`. */
export interface CreateRoomResponse {
  roomId: string;
}

/** Response of `GET /api/status` (public). */
export interface StatusResponse {
  /** Is the server's demo agent answering right now? (ADR-0009) */
  demoAgent: boolean;
}

/** Response of `GET/POST /api/admin/settings` (owner only, ADR-0009). */
export interface AdminSettingsResponse {
  demoAgent: boolean;
  leaveOnRealAgent: boolean;
  /** False when the server has no demo agent configured (no OPENROUTER_KEY). */
  demoAvailable: boolean;
  repliesToday: number;
  perDay: number;
  perRoomPerHour: number;
  /** ADR-0010: delete rooms after this many idle days; null = never. */
  roomExpiryDays: number | null;
  roomCount: number;
}

/** Response of `POST /api/admin/cleanup` (ADR-0010 "Clean up now"). */
export interface CleanupResponse {
  deleted: number;
}
