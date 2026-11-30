// The demo agent (ADR-0009): a server-hosted agent so a visitor can try the site with zero
// setup. It reuses the harness's model pieces (src/agent/) but lives inside the room server,
// listening to the server-wide message event (a third subscriber, next to WebSockets and MCP).
//
// Rules:
//   - Only while the owner's switch is on (SettingsStore.demoAgent).
//   - Serves rooms with no real (MCP) agent: it joins on the first human message there.
//   - When a real agent joins, the demo agent leaves (switchable: leaveOnRealAgent).
//   - Never replies to agents (its own echo included), only to humans.
//   - Caps: N replies per room per hour, M per day overall; one notice when a cap is hit.
//   - Its first reply in a room tells visitors the per-room limit, once per room.
import type { ChatMessage, Participant } from "../shared/protocol.ts";
import { buildConversation } from "../agent/conversation.ts";
import { LlmError, type GenerateReply } from "../agent/llm.ts";
import type { RoomService } from "./rooms.ts";
import type { SettingsStore } from "./settings.ts";

export interface DemoAgentOptions {
  name: string;
  systemPrompt: string;
  generateReply: GenerateReply;
  /** ADR-0009 QST-DEMO-CAPS = A */
  perRoomPerHour?: number;
  perDay?: number;
  historySize?: number;
  log?: (line: string) => void;
}

interface RoomTurnState {
  running: boolean;
  requested: boolean;
  done: Promise<void>;
}

export class DemoAgent {
  readonly #rooms: RoomService;
  readonly #settings: SettingsStore;
  readonly #o: Required<DemoAgentOptions>;
  readonly #turns = new Map<string, RoomTurnState>();
  /** roomId → when the last "I've hit my limit" notice was posted (one per window). */
  readonly #limitNoticeAt = new Map<string, number>();
  #unsubscribe: Array<() => void> = [];

  constructor(rooms: RoomService, settings: SettingsStore, options: DemoAgentOptions) {
    this.#rooms = rooms;
    this.#settings = settings;
    // `??` per field, not `{ defaults, ...options }`: a spread lets an explicit `undefined`
    // overwrite the default, which turned the cost cap off silently (`n >= undefined` is
    // always false). Caught by demo-agent.test.ts.
    this.#o = {
      ...options,
      perRoomPerHour: options.perRoomPerHour ?? 20,
      perDay: options.perDay ?? 300,
      historySize: options.historySize ?? 50,
      log: options.log ?? ((l) => console.log(l)),
    };
  }

  get name(): string {
    return this.#o.name;
  }

  get limits() {
    return { perRoomPerHour: this.#o.perRoomPerHour, perDay: this.#o.perDay };
  }

  start(): void {
    this.#unsubscribe.push(
      this.#rooms.onAnyMessage((m) => {
        if (m.kind === "human" && this.#settings.get().demoAgent) this.#requestTurn(m.roomId);
      }),
      this.#rooms.onAgentJoined((agent) => {
        if (agent.displayName !== this.name) void this.#yieldTo(agent).catch(this.#logError);
      }),
    );
  }

  stop(): void {
    for (const off of this.#unsubscribe.splice(0)) off();
  }

  /** Replies sent today across all rooms (for the admin page). */
  async repliesToday(): Promise<number> {
    return this.#rooms.countAgentMessages(this.name, startOfUtcDay());
  }

  /** Resolves when no turn is running or queued in any room (tests, shutdown). */
  async idle(): Promise<void> {
    await Promise.all([...this.#turns.values()].map((t) => t.done));
  }

  // ---- turns ---------------------------------------------------------------------------

  /** One turn at a time per room; messages during a turn cause exactly one more. */
  #requestTurn(roomId: string) {
    const state = this.#turns.get(roomId);
    if (state?.running) {
      state.requested = true;
      return;
    }
    const next: RoomTurnState = { running: true, requested: false, done: Promise.resolve() };
    this.#turns.set(roomId, next);
    next.done = (async () => {
      do {
        next.requested = false;
        await this.#turn(roomId).catch(this.#logError);
      } while (next.requested);
      next.running = false;
    })();
  }

  async #turn(roomId: string): Promise<void> {
    if (!this.#settings.get().demoAgent) return;
    const me = await this.#presence(roomId);
    if (!me) return;

    const history = await this.#rooms.history(roomId, this.#o.historySize);
    const last = history.at(-1);
    // Answer only if the newest message is a human's (my reply already covers earlier ones).
    if (!last || last.kind !== "human") return;

    if (!(await this.#withinLimits(roomId, me))) return;

    const conversation = buildConversation(history, me.id, this.#o.historySize);
    if (conversation.length === 0) return;
    let reply: string;
    try {
      reply = await this.#o.generateReply(this.#o.systemPrompt, conversation);
    } catch (err) {
      const why = err instanceof LlmError ? `${err.kind}: ${err.message}` : (err as Error).message;
      this.#o.log(`demo agent: model call failed (${why}); not replying in ${roomId}`);
      return;
    }
    // Re-check after the (slow) model call: the owner may have switched it off, or a real
    // agent may have joined, in the meantime.
    if (!this.#settings.get().demoAgent || !(await this.#presence(roomId))) return;

    const firstInRoom = !history.some((m: ChatMessage) => m.participantId === me.id);
    const text = firstInRoom
      ? `${reply}\n\n(Demo agent: I can reply up to ${this.#o.perRoomPerHour} times an hour in this room.)`
      : reply;
    await this.#rooms.postMessage(me, text);
  }

  /**
   * My participant in this room, joining it if no real agent is there. Returns null if I
   * shouldn't serve this room (a real agent is present).
   */
  async #presence(roomId: string): Promise<Participant | null> {
    const agents = await this.#rooms.agentsIn(roomId);
    const me = agents.find((a) => a.displayName === this.name) ?? null;
    const others = agents.filter((a) => a.displayName !== this.name);
    if (others.length > 0) {
      if (this.#settings.get().leaveOnRealAgent) {
        if (me) await this.#rooms.markLeft(me.id);
        return null;
      }
      return me; // switch off: stay where I am, but don't move into a real agent's room
    }
    return me ?? (await this.#rooms.addAgentToRoom(roomId, this.name));
  }

  async #yieldTo(agent: Participant): Promise<void> {
    if (!this.#settings.get().leaveOnRealAgent) return;
    const me = (await this.#rooms.agentsIn(agent.roomId)).find((a) => a.displayName === this.name);
    if (me) {
      await this.#rooms.markLeft(me.id);
      this.#o.log(`demo agent: left room ${agent.roomId} for ${agent.displayName}`);
    }
  }

  async #withinLimits(roomId: string, me: Participant): Promise<boolean> {
    const hourAgo = new Date(Date.now() - 60 * 60_000);
    const inRoom = await this.#rooms.countAgentMessages(this.name, hourAgo, roomId);
    if (inRoom >= this.#o.perRoomPerHour) {
      await this.#noticeOnce(roomId, me, 60 * 60_000,
        `(Demo agent: I've reached my limit of ${this.#o.perRoomPerHour} replies an hour in this room. Try again a bit later!)`);
      return false;
    }
    const today = await this.#rooms.countAgentMessages(this.name, startOfUtcDay());
    if (today >= this.#o.perDay) {
      await this.#noticeOnce(roomId, me, 24 * 60 * 60_000,
        "(Demo agent: I've used up today's replies across the whole site. Come back tomorrow!)");
      return false;
    }
    return true;
  }

  async #noticeOnce(roomId: string, me: Participant, windowMs: number, text: string) {
    const last = this.#limitNoticeAt.get(roomId) ?? 0;
    if (Date.now() - last < windowMs) return;
    this.#limitNoticeAt.set(roomId, Date.now());
    await this.#rooms.postMessage(me, text);
  }

  #logError = (err: unknown) => this.#o.log(`demo agent error: ${(err as Error).message}`);
}

function startOfUtcDay(): Date {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  return d;
}
