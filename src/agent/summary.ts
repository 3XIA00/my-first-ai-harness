// The room's running summary (ADR-0013 QST-CONTEXT-RESEARCHED = B): when a room outgrows the
// reading budget, its oldest messages are folded into a short summary that the agent reads
// before the messages it still sees in full. The same idea as Claude Code's auto-compact,
// claude.ai's summarizing of long chats, and Codex's auto-compaction; done here by one
// ordinary model call, since we reach the model through OpenRouter.
import type { ChatMessage } from "../shared/protocol.ts";
import { messageText, type ConversationTurn } from "./conversation.ts";

export const SUMMARY_PROMPT = `You keep the running summary of a chat room for an AI chat companion. The companion can no longer see the older messages in full, only your summary, so it must keep what matters later:
- who is in the room, and what they told about themselves (names, plans, preferences);
- what people shared (notes, documents, files): their key content, facts, numbers and dates, not just that something was shared;
- questions asked and the answers given, decisions made, and anything still open.
Update the summary so far with the new messages. Drop small talk that no longer matters. Write in the language the room uses. At most 400 words. Reply with the updated summary only.`;

/** What the summarizer is shown: the summary so far, then the messages to fold in. */
export function foldRequest(summarySoFar: string | null, messages: ChatMessage[]): ConversationTurn[] {
  const lines = messages.map((m) => `${m.displayName}${m.kind === "agent" ? " (the companion)" : ""}: ${messageText(m)}`);
  return [
    {
      role: "user",
      content: `Summary so far:\n${summarySoFar ?? "(none yet)"}\n\nNew messages to fold in, oldest first:\n\n${lines.join("\n\n")}`,
    },
  ];
}

/** The agent's instructions, with the room's summary (if any) appended. */
export function withSummary(systemPrompt: string, summary: string | null): string {
  return summary
    ? `${systemPrompt}\n\nEarlier in this room (a summary of messages you can no longer see in full):\n${summary}`
    : systemPrompt;
}
