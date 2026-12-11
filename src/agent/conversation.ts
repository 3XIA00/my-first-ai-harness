// What the model sees: room messages turned into a chat conversation (ADR-0006).
//
// The model has no memory of its own. On every reply the harness re-sends this conversation,
// and the model "remembers" exactly what's in it. This is the one place that decides what
// goes in, so a future phase can change the window or add compression (ADR-0006
// QST-HISTORY-WINDOW: "make sure the code is flexible").
import type { ChatMessage } from "../shared/protocol.ts";

/**
 * What the model answers when it judges that nothing should be posted (ADR-0013
 * QST-WHEN-TO-ANSWER = D): e.g. "part 1 of 2", or a chat that has clearly ended. The persona
 * tells it when; the caller then posts nothing.
 */
export const NO_REPLY = "[no reply]";

export function isNoReply(reply: string): boolean {
  return reply.trim().replace(/^`+|`+$/g, "").replace(/\.$/, "").trim().toLowerCase() === NO_REPLY;
}

export interface ConversationTurn {
  role: "user" | "assistant";
  content: string;
}

/**
 * A message as the model reads it: its text, then the attached file's text if any, marked
 * so the model knows where the file begins and ends (ADR-0013 QST-LONG-INPUT = B).
 */
export function messageText(m: ChatMessage): string {
  if (!m.attachment) return m.body;
  const file = `[Attached file: ${m.attachment.name}]\n${m.attachment.text}\n[End of file: ${m.attachment.name}]`;
  return m.body ? `${m.body}\n\n${file}` : file;
}

/** How much the in-room agent reads per reply (ADR-0013 QST-CONTEXT-RESEARCHED = B). */
export const READING_BUDGET_TOKENS = 60_000;

/**
 * A rough token count, good enough for a budget: about 4 characters per token for Latin
 * text, but about 1 per character for Chinese, Japanese, emoji and other non-ASCII text, which
 * tokenizes far more densely. Errs high, so the budget is never exceeded by much.
 */
export function estimateTokens(text: string): number {
  let ascii = 0;
  let other = 0;
  for (const ch of text) {
    if (ch.charCodeAt(0) < 128) ascii++;
    else other++;
  }
  return Math.ceil(ascii / 4) + other;
}

/**
 * The newest messages that fit in `budgetTokens`, oldest first. The newest message is always
 * included whole, even alone over budget: it's the one being answered.
 */
export function withinBudget(messages: ChatMessage[], budgetTokens: number): ChatMessage[] {
  let used = 0;
  let start = messages.length;
  while (start > 0) {
    const m = messages[start - 1]!;
    const cost = estimateTokens(m.displayName) + estimateTokens(messageText(m)) + 4;
    if (start < messages.length && used + cost > budgetTokens) break;
    used += cost;
    start--;
  }
  return messages.slice(start);
}

/**
 * Map room messages to model turns: my own messages are `assistant`; everyone else's are
 * `user`, written "Name: text" so the model knows who's speaking. Consecutive messages with
 * the same role are merged (two quick lines from a friend become one turn), because chat APIs
 * expect user and assistant turns to alternate. Only the last `windowSize` messages are used,
 * and of those, only the newest that fit `budgetTokens` (when given).
 */
export function buildConversation(
  messages: ChatMessage[],
  myParticipantId: string,
  windowSize: number,
  budgetTokens = Infinity,
): ConversationTurn[] {
  const turns: ConversationTurn[] = [];
  for (const m of withinBudget(messages.slice(-windowSize), budgetTokens)) {
    const role = m.participantId === myParticipantId ? "assistant" : "user";
    const content = role === "assistant" ? messageText(m) : `${m.displayName}: ${messageText(m)}`;
    const last = turns.at(-1);
    if (last?.role === role) last.content += `\n${content}`;
    else turns.push({ role, content });
  }
  // A conversation must start with the user; drop a leading reply whose prompt fell out of
  // the window.
  while (turns[0]?.role === "assistant") turns.shift();
  return turns;
}
