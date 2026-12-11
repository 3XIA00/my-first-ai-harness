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
//   - When to answer (ADR-0013 QST-WHEN-TO-ANSWER = D): it waits for a quiet moment (no new
//     human message for `quietMs`), but never longer than `maxWaitMs` after the first
//     unanswered one, so a fast room is never starved. Then one model call, which may answer
//     or decline with "[no reply]". One turn at a time per room; messages that arrive while it
//     is writing get a follow-up turn.
import type { ChatMessage, Participant } from "../shared/protocol.ts";
import { buildConversation, estimateTokens, isNoReply, messageText, READING_BUDGET_TOKENS } from "../agent/conversation.ts";
import { foldRequest, SUMMARY_PROMPT, withSummary } from "../agent/summary.ts";
import { LlmError, type GenerateReply, type ReplyOptions } from "../agent/llm.ts";
import type { RoomService } from "./rooms.ts";
import type { SettingsStore } from "./settings.ts";

export interface DemoAgentOptions {
  name: string;
  systemPrompt: string;
  generateReply: GenerateReply;
  /** ADR-0009 QST-DEMO-CAPS = A */
  perRoomPerHour?: number;
  perDay?: number;
  /** At most this many messages after the summary are fetched; of those, the budget decides. */
  historySize?: number;
  /** ADR-0013 QST-CONTEXT-RESEARCHED: how much the agent reads per reply. */
  budgetTokens?: number;
  /** ADR-0013: wait this long after the newest human message before answering… */
  quietMs?: number;
  /** …but never longer than this after the first message not yet answered. */
  maxWaitMs?: number;
  log?: (line: string) => void;
}

interface RoomTurnState {
  running: boolean;
  /** Pending quiet-moment timer, if a turn is scheduled. */
  timer?: ReturnType<typeof setTimeout>;
  /** When the oldest message not yet handled arrived (for the maxWaitMs ceiling). */
  firstPendingAt?: number;
  /**
   * The newest message id the last completed reply had read. A reply covers what it read,
   * not what was posted while it was being written (the lost-part-2 bug, ADR-0013).
   * In memory only: after a restart, my own newest message stands in for it.
   */
  answeredThrough?: bigint;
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
      historySize: options.historySize ?? 500,
      budgetTokens: options.budgetTokens ?? READING_BUDGET_TOKENS,
      quietMs: options.quietMs ?? 4_000,
      maxWaitMs: options.maxWaitMs ?? 15_000,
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
    // Drop scheduled (not yet started) turns, so nothing runs after shutdown.
    for (const state of this.#turns.values()) {
      clearTimeout(state.timer);
      state.timer = undefined;
    }
  }

  /** Replies sent today across all rooms (for the admin page). */
  async repliesToday(): Promise<number> {
    return this.#rooms.countAgentMessages(this.name, startOfUtcDay());
  }

  /** Resolves when no turn is running or scheduled in any room (tests, shutdown). */
  async idle(): Promise<void> {
    const busy = () => [...this.#turns.values()].some((t) => t.running || t.timer !== undefined);
    while (busy()) await new Promise((r) => setTimeout(r, 20));
  }

  // ---- turns ---------------------------------------------------------------------------

  /** A human spoke: (re)start the wait for a quiet moment, unless a turn is running. */
  #requestTurn(roomId: string) {
    let state = this.#turns.get(roomId);
    if (!state) this.#turns.set(roomId, (state = { running: false }));
    state.firstPendingAt ??= Date.now();
    // While a turn runs, just note it: the turn's end schedules the next one.
    if (!state.running) this.#schedule(roomId, state);
  }

  #schedule(roomId: string, state: RoomTurnState) {
    clearTimeout(state.timer);
    const ceiling = (state.firstPendingAt ?? Date.now()) + this.#o.maxWaitMs - Date.now();
    const delay = Math.max(0, Math.min(this.#o.quietMs, ceiling));
    state.timer = setTimeout(() => void this.#run(roomId, state), delay);
  }

  async #run(roomId: string, state: RoomTurnState) {
    state.timer = undefined;
    state.firstPendingAt = undefined;
    state.running = true;
    await this.#turn(roomId, state).catch(this.#logError);
    state.running = false;
    // Messages arrived while I was writing: wait for quiet again, then a follow-up turn.
    if (state.firstPendingAt !== undefined) this.#schedule(roomId, state);
  }

  async #turn(roomId: string, state: RoomTurnState): Promise<void> {
    if (!this.#settings.get().demoAgent) return;
    const me = await this.#presence(roomId);
    if (!me) return;

    // Everything after the room's running summary (ADR-0013): the summary stands in for the rest.
    const summary = await this.#rooms.summary(roomId);
    const history = await this.#rooms.history(roomId, this.#o.historySize, summary.through ?? undefined);
    const newest = history.at(-1);
    // Answer only humans' messages that no earlier reply has read. Not "is the newest
    // message a human's": a reply posted after part 2 arrived was written before it, so
    // that rule left part 2 unanswered (ADR-0013, the lost-part-2 bug).
    const mine = history.filter((m) => m.participantId === me.id).at(-1);
    const answered = state.answeredThrough ?? (mine ? BigInt(mine.id) : 0n);
    const unread = (m: ChatMessage) => m.kind === "human" && BigInt(m.id) > answered;
    if (!history.some(unread)) return;

    if (!(await this.#withinLimits(roomId, me))) return;

    // Show the model the room as I experienced it: messages my last reply hadn't read come
    // after that reply, even if they were stored before it. Otherwise the conversation would
    // end with my own reply, which the model can't answer (and newer models reject).
    const asExperienced = [...history.filter((m) => !unread(m)), ...history.filter(unread)];
    const { reading, summaryText } = await this.#foldIfNeeded(roomId, asExperienced, unread, summary.text);
    const conversation = buildConversation(reading, me.id, this.#o.historySize, this.#o.budgetTokens);
    if (conversation.length === 0) return;
    let reply: string;
    try {
      reply = await this.#o.generateReply(
        withSummary(this.#o.systemPrompt, summaryText),
        conversation,
        replyDepth(history.filter(unread)),
      );
    } catch (err) {
      const why = err instanceof LlmError ? `${err.kind}: ${err.message}` : (err as Error).message;
      this.#o.log(`demo agent: model call failed (${why}); not replying in ${roomId}`);
      return;
    }
    state.answeredThrough = BigInt(newest!.id);
    if (isNoReply(reply)) {
      this.#o.log(`demo agent: chose not to reply in ${roomId}`);
      return;
    }
    // Re-check after the (slow) model call: the owner may have switched it off, or a real
    // agent may have joined, in the meantime.
    if (!this.#settings.get().demoAgent || !(await this.#presence(roomId))) return;

    // Asked of the database, not `history`: my first reply may already be in the summary.
    const firstInRoom = (await this.#rooms.countAgentMessages(this.name, new Date(0), roomId)) === 0;
    const text = firstInRoom
      ? `${reply}\n\n(Demo agent: I can reply up to ${this.#o.perRoomPerHour} times an hour in this room.)`
      : reply;
    await this.#rooms.postMessage(me, text);
  }

  /**
   * ADR-0013 QST-CONTEXT-RESEARCHED = B. When what the agent would read outgrows the budget
   * (or piles up past MAX_UNSUMMARIZED messages), fold the oldest messages into the room's
   * running summary until about half the budget is left, so the extra model call happens
   * only now and then, not on every turn. Never folds a message not yet answered, or anything
   * after one. If the summary call fails, the budget alone decides (the oldest drop out).
   */
  async #foldIfNeeded(
    roomId: string,
    reading: ChatMessage[],
    unread: (m: ChatMessage) => boolean,
    summarySoFar: string | null,
  ): Promise<{ reading: ChatMessage[]; summaryText: string | null }> {
    const cost = (m: ChatMessage) => estimateTokens(m.displayName) + estimateTokens(messageText(m)) + 4;
    let tokens = reading.reduce((n, m) => n + cost(m), 0);
    let count = reading.length;
    if (tokens <= this.#o.budgetTokens && count <= MAX_UNSUMMARIZED) return { reading, summaryText: summarySoFar };

    const firstUnread = reading.filter(unread).reduce((min, m) => (BigInt(m.id) < min ? BigInt(m.id) : min), BigInt(Number.MAX_SAFE_INTEGER));
    let n = 0;
    while (
      n < reading.length &&
      !unread(reading[n]!) &&
      BigInt(reading[n]!.id) < firstUnread &&
      (tokens > this.#o.budgetTokens / 2 || count > MAX_UNSUMMARIZED / 2)
    ) {
      tokens -= cost(reading[n]!);
      count--;
      n++;
    }
    const fold = reading.slice(0, n);
    if (fold.length === 0) return { reading, summaryText: summarySoFar };

    let updated: string;
    try {
      updated = (await this.#o.generateReply(SUMMARY_PROMPT, foldRequest(summarySoFar, fold), { effort: "low", maxTokens: 2_000 })).trim();
      if (!updated || isNoReply(updated)) throw new Error("empty summary");
    } catch (err) {
      this.#o.log(`demo agent: couldn't update the summary in ${roomId} (${(err as Error).message}); reading by budget only`);
      return { reading, summaryText: summarySoFar };
    }
    await this.#rooms.setSummary(roomId, updated, fold.at(-1)!.id);
    this.#o.log(`demo agent: folded ${fold.length} messages into the summary of ${roomId}`);
    return { reading: reading.slice(n), summaryText: updated };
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

/** Messages not yet in the summary above which the agent folds, even if they fit the budget. */
const MAX_UNSUMMARIZED = 400;

/** Characters of new material (typed text plus attached files) above which the agent thinks harder (ADR-0013). */
export const LONG_INPUT_CHARS = 1_500;

/**
 * ADR-0013 QST-REPLY-DEPTH = C: chat gets a quick answer (low effort, 2,000-token cap); long
 * material gets a more thoughtful one (medium effort, 4,000-token cap, since thinking counts
 * toward the cap and a thoughtful answer must not be cut off mid-sentence).
 */
export function replyDepth(newMessages: ChatMessage[]): ReplyOptions {
  const length = newMessages.reduce((n, m) => n + messageText(m).length, 0);
  return length > LONG_INPUT_CHARS ? { effort: "medium", maxTokens: 4_000 } : { effort: "low", maxTokens: 2_000 };
}

function startOfUtcDay(): Date {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  return d;
}
