<!-- adr template version: "adr 3.12.0" -->
<!--
adr teaching map: the example is not the teaching — these are the up-links from this file to what teaches its form; load them rather than winging it. (Sibling: the template-version marker dates the mold this file was minted from.)
  skill: adr-authoring
  mcp: adrs4ai
  plugin: adr@adrs4ai
-->

# In-Room Agent: When to Answer and How to Take In Long Context

- **Date**: 2026-12-11
- **Iteration**: 4
- **Status**: Implemented
- **Deciders**: 3XIA00; Saddler 5.5 (claude-opus-5-5)

**TL;DR**: The server's own in-room agent becomes the product (connecting your own agent moves to the backlog, kept as is). Next we make it better: let people paste long context in one message, choose what the agent reads by size instead of by message count, and let it judge when to answer.

---

## Originating Context

**Source**: 3XIA00 (chat, 2026-12-11), relaying feedback from the professor after a live try of the demo agent:

> *"I think adding your own agent is too complex, and it goes against the main killer feature of this concept which is that it is self-contained. Your ideas are good, you don't have to explore them all in the same project."*

> He felt a bit annoyed by the 4k input limit. He wanted to feed Testie (the demo agent) but the context was longer than 4k, so he had to send 2 different messages.

3XIA00: *"Based on these feedbacks, I think our next move should be focusing on improving the default in-room agent performance. Including self-judgment of answer or not, proper way of feeding context. What is your idea?"* And, mid-discussion: *"the connect your own agent part should be in backlog instead of just throw away."*

**Agency Grant**: "What is your idea?": propose, then 3XIA00 decides.

---

## Explicitation

**What I understand**:

1. **A change of focus, not of code.** Until now the plan (ADR-0001, ADR-0003) was that owners' own agents join over MCP, and the server's demo agent (ADR-0009) was a stand-in for visitors. Now the in-room agent *is* the product: a room works on its own, with nothing to install. The MCP endpoint and the PC harness (ADR-0005, ADR-0006) stay as they are, working and tested, but get no new work: **backlog**, not removed.
2. **What happened to the professor, in the code.** Two limits stacked up:
   - `MAX_MESSAGE_LENGTH = 4000` characters (`src/shared/protocol.ts`), checked by the server for every message.
   - The demo agent answers as soon as a human message arrives (`src/server/demo-agent.ts`, `#turn`). So it answered **part 1** before part 2 was sent, replying to half the context. Worse, if part 2 arrived **while the model was still writing** the reply to part 1, part 2 is never answered: the follow-up turn sees the agent's own reply as the newest message ("my reply already covers earlier ones") and stops, though that reply was written before part 2 existed. A real bug, found while writing this ADR; fixed with QST-WHEN-TO-ANSWER, with a regression test.
3. **A third limit he didn't hit yet:** the message box is a one-line `<input>` (`src/client/App.tsx`). Pasting a multi-line text into it **drops the line breaks**, so pasted documents arrive as one long line.
4. **What the agent reads** is the last 50 messages (`historySize`), whatever their length. With 4,000-character messages, that's at most about 200,000 characters. If messages can be much longer, a count of messages no longer bounds what the model reads (or what it costs).
5. **The persona works against long input.** `src/agent/persona.md` says "keep replies short: usually one to three sentences" and "don't do long documents". Good for chit-chat, wrong when someone pastes a page and asks about it. Replies are also capped at 1,000 tokens (`src/agent/llm.ts`).

**Assumptions**:

- The agent stays server-hosted and paid from the existing OpenRouter key, under the existing caps (ADR-0009: 20 replies per room per hour, 300 per day, and a $5/month limit on the key). Longer context makes each reply cost more; the caps still bound the worst case.
- Rooms stay 1:1-ish for now (a friend and the agent). The "when to answer" judgment matters even more in phase 2 (shared room); the mechanism chosen here should carry over.

**Confirm**: 3XIA00.

---

## Proposed design (Saddler 5.5)

Four pieces, each small, built in this order:

1. **Long input** (QST-LONG-INPUT): a bigger limit and a multi-line box.
2. **What the agent reads** (QST-CONTEXT-WINDOW): a size budget instead of "last 50 messages".
3. **When to answer** (QST-WHEN-TO-ANSWER): wait for a quiet moment, and let the model decline.
4. **How it answers long input** (QST-REPLY-DEPTH): the persona and reply length adapt to what was sent.

How we'll know it got better: QST-QUALITY-CHECK.

---

## Questions

### QST-LONG-INPUT: How should people give the agent long context?
- Status: answered — B, refined: typing stays at 4,000 characters; .txt and .md files can be attached, not counted in the 4,000
- Why asking: the professor had to split his context into 2 messages (4,000-character limit), and the one-line box drops line breaks from pasted text.
- Need: pick a letter (or override — any shape answers)

Options:
- **A — Bigger limit + multi-line box**: raise the limit to 20,000 characters (about 5,000 words, several pages), and make the message box a multi-line box that grows as you type: Enter sends, Shift+Enter starts a new line, pasted line breaks are kept. Small change: one constant, the box, and tests.
- **B — A + attach a text file**: also a "📎" button to send a `.txt` / `.md` file as a message (its text, shown collapsed in the chat). Handy for long documents; more page work, and still bounded by the limit.
- **C — A + room notes**: also a "Room notes" panel: text pinned to the room that the agent always reads, however old the chat gets (e.g. "here's my project brief"). Separates *background* from *conversation*; needs a new table and page panel.
- **D — Keep 4,000, join parts automatically**: no limit change; instead the agent treats messages sent within a short time as one (QST-WHEN-TO-ANSWER does that). The professor would still split by hand.

**Recommendation**: (by Saddler 5.5, claude-opus-5-5, 2026-12-11)
**A — Bigger limit + multi-line box.** *Rationale*: it fixes exactly what the professor hit (one message instead of two) and the line-break loss he would have hit next, with the smallest change. 20,000 characters fits a few pages; with the size budget (QST-CONTEXT-WINDOW) the agent always reads the newest message whole. B and C are good next steps once we see how people use long messages: C especially, if people keep re-pasting the same background. *Confidence*: 0.7 — because A is surely needed under any option, but whether 20,000 is the right number is a guess. *If wrong*: if people mostly paste *the same* background again and again, this flips to **C**; if they paste whole documents, to **B**.

**ANS:** (by 3XIA00)
B. I think 4000 for typing inbox(I think this is a reasonable length for hand written messages), but we add a function to allow attaching .txt and .md file. The file is not counted in the 4000 limit.

---

### QST-CONTEXT-WINDOW: What should the agent read on each reply, once messages can be long?
- Status: answered — with a question back (how do Anthropic and OpenAI handle it?); researched and re-asked as QST-CONTEXT-RESEARCHED
- Why asking: today it reads the last 50 messages (ADR-0006 QST-HISTORY-WINDOW, where 3XIA00 asked to keep this flexible). With long messages, 50 messages can be far more than the model should read: slower, costlier, and the newest message could be crowded out.
- Need: pick a letter (or override — any shape answers)

Options:
- **A — Keep "last 50 messages"**: no change. Simple, but what the model reads (and pays for) grows with message length.
- **B — A size budget**: newest messages first, until about 30,000 tokens (roughly 100,000 characters); the newest message is always read whole. Older messages that don't fit are left out. Predictable cost and speed per reply.
- **C — B + a summary of what fell out**: when old messages drop out, the agent keeps a short running summary of them ("earlier, Ana said she's planning a trip to Kyoto…") and reads it first. Remembers long chats; costs an extra model call now and then, and a summary can lose details.

**Recommendation**: (by Saddler 5.5, claude-opus-5-5, 2026-12-11)
**B — A size budget.** *Rationale*: it's the direct answer to "messages can now be long": the bound moves from *count* to *size*, which is what cost and speed depend on. It's one function (`buildConversation` in `src/agent/conversation.ts`, shared by the demo agent and the harness), easy to test without a model. 30,000 tokens is well inside the model's window and leaves room for the reply. C is worth it only once rooms have long-running chats that outgrow the budget; today's rooms rarely do. *Confidence*: 0.75 — because B is clearly needed once A of QST-LONG-INPUT lands, but the budget number is a starting guess. *If wrong*: if people come back to the same room over days and expect it to remember the beginning, this flips to **C**.

**ANS:** (by 3XIA00)
I wonder how anthropic deals with this with claude code and claude.ai and how OpenAI deals with this with ChatGpt and Codex?

---

NOT: research for 3XIA00's question (Saddler 5.5, 2026-12-11, web search plus Anthropic's API reference). Official pages where they exist; third-party write-ups disagree on exact numbers, so only the shared pattern is relied on.

| Product | Standing context, always read | When the chat gets too long | Big files |
|---|---|---|---|
| **Claude Code** | `CLAUDE.md` (survives every compaction) | **auto-compact**: near the window's limit, earlier conversation is replaced by a summary ([docs](https://code.claude.com/docs/en/context-window)) | read on demand by tools |
| **claude.ai** | Project instructions and knowledge | on paid plans, **earlier messages are summarized** so the chat continues; otherwise "start a new chat" ([support](https://support.claude.com/en/articles/11647753-understanding-usage-and-length-limits)) | attachments count toward the window |
| **ChatGPT** | Project instructions and files; saved memory (separate from the chat) | the **oldest messages drop out** silently; very long chats get "conversation too long" (third-party and forum reports; no official page found) | converted to text, or retrieved in snippets in Projects |
| **Codex CLI** | `AGENTS.md` (re-read after compaction) | **auto-compaction** at a set share of the window, with a configurable summary prompt ([OpenAI on the Codex loop](https://openai.com/blog/unrolling-the-codex-agent-loop), [issue #4106](https://github.com/openai/codex/issues/4106)) | read on demand by tools |

**The shared pattern**: (1) a little *standing* context that is always read; (2) the recent conversation read whole; (3) when it no longer fits, older parts are **summarized** (Claude Code, claude.ai, Codex) or **dropped** (ChatGPT). The Claude API offers the summarizing as a feature ("compaction"), but we call the model through OpenRouter, so we'd do it ourselves.

**What differs for us**: those products run close to the model's full window (hundreds of thousands of tokens) because each user's plan pays. Ours is one shared key with a $5/month limit, so we want a smaller budget. It's cheap at our scale: the model we use costs about $0.10 per million input tokens, so reading 60,000 tokens costs about $0.006 per reply.

### QST-CONTEXT-RESEARCHED: Given how others do it, what should the agent read on each reply?
- Status: answered — B
- Why asking: re-asks QST-CONTEXT-WINDOW with the research above, now that attached files (QST-LONG-INPUT) can be long too.
- Need: pick a letter (or override — any shape answers)

Options:
- **A — Size budget, oldest drop out (the ChatGPT way)**: newest messages first, up to about 60,000 tokens (roughly 240,000 characters; the newest message and its file always read whole). Anything older is forgotten silently. Simple and predictable.
- **B — Size budget + a summary of what dropped out (the Claude Code / claude.ai / Codex way)**: like A, but when messages drop out, one extra model call folds them into a short running summary of the room (a few hundred words), which the agent reads first. The agent remembers the gist of a long room. Only rooms that outgrow the budget pay for it.
- **C — Read almost everything**: a budget near the model's full window (hundreds of thousands of tokens), no summary. Nothing forgotten; up to about $0.05 per reply in a big room, so the $5/month limit could be reached by a few busy rooms.

**Recommendation**: (by Saddler 5.5, claude-opus-5-5, 2026-12-11)
**B — Size budget + a summary of what dropped out.** *Rationale*: it's what three of the four products do, and the professor's use (feed it context, then talk about it) is exactly the case where silently forgetting the beginning (A) would look broken. Build it in two steps: the budget first (needed now, since files can be long), then the summary, which only rooms that outgrow 60,000 tokens ever use. C spends the shared key on rooms that don't need it. *Confidence*: 0.7 — because B matches the common practice and the professor's use, but a summary can lose a detail someone later asks about. *If wrong*: if the summaries keep losing what people ask about, this flips to **C** for small rooms; if no room ever outgrows the budget, the summary step is simply never built (A in practice).

**ANS:** (by 3XIA00)
B makes sense

---

### QST-WHEN-TO-ANSWER: How should the agent judge whether to answer now?
- Status: answered — D, with a concern about fast rooms (answered in the note below)
- Why asking: the professor's part 1 got a reply before part 2 arrived. More generally, not every message needs an answer ("ok thanks", "wait, one more thing…"), and in phase 2's shared room most won't. 3XIA00 asked for "self-judgment of answer or not".
- Need: pick a letter (or override — any shape answers)

Options:
- **A — Wait for a quiet moment**: after a human message, the agent waits a few seconds (e.g. 4) and starts over if another message arrives, then answers everything at once. Catches quick follow-ups; can't tell "I'll send more in a minute" from "done". No extra cost.
- **B — The model may decline, in the same call**: the instructions say: if the message is clearly unfinished ("part 1 of 2", "more coming") or needs no reply, answer with only `[no reply]`; the server then posts nothing. Smart, and no extra call; the model will sometimes misjudge.
- **C — A separate "should I answer?" call**: a short, cheap model call before each reply, asking only yes or no. Easy to inspect and tune on its own; adds a model call (cost and a second of delay) to every message.
- **D — A + B**: wait for a quiet moment, then let the model decline. A handles fast typists and split pastes; B handles "more coming" and "ok thanks".

**Recommendation**: (by Saddler 5.5, claude-opus-5-5, 2026-12-11)
**D — A + B.** *Rationale*: the professor's case is mostly a timing problem (A fixes it for free), and the rest is a judgment problem the model is already good at when asked (B, no extra call). Both live in the existing turn logic (`#turn` in `src/server/demo-agent.ts`, which already runs one turn at a time per room). In phase 2, the same "may decline" rule becomes "answer only if mentioned or clearly addressed", so B carries over. C costs a call per message for a judgment B gets inside the reply call. *Confidence*: 0.7 — because A + B covers both causes seen, but B's misjudgments need checking (QST-QUALITY-CHECK). *If wrong*: if the model declines too often or too rarely and prompting can't fix it, this flips to **C**, which can be tuned on its own.

**ANS:** (by 3XIA00)
D. we let the model to decide answer or not. We might need a system prompt for this? Also for A, adding this might cause message flooding the model. Imagine: in a fast pace room, A and B are talking quickly. The model keeps receiving messages before it can actually sends a respond.

---

NOT: spelling fixed in two answers (ADR-0011 QST-ANSWER-TYPOS B): lenth → length (QST-LONG-INPUT), pase → pace (QST-WHEN-TO-ANSWER).

NOT: 3XIA00's questions in the QST-WHEN-TO-ANSWER answer, answered (Saddler 5.5, 2026-12-11):
- *"We might need a system prompt for this?"* Yes: a short section in the agent's instructions (`src/agent/persona.md`) saying when to answer and when to send only `[no reply]`, with examples ("part 1 of 2", "ok thanks"). That's the whole mechanism for the model's side.
- *"Message flooding … the model keeps receiving messages before it can actually send a response."* Two guards:
  - **The wait has a ceiling.** The agent waits for 4 quiet seconds, but never more than 15 seconds after the first message it hasn't answered. So a fast room still gets an answer every 15 seconds at most; it is never starved.
  - **One turn at a time, reading everything new.** The agent never runs two replies at once in a room (it already works this way). Messages that arrive while it's writing aren't lost: after posting, it checks for human messages newer than what it read, and if there are any, it takes one more turn that reads them all together and may answer, or decline. This also fixes the lost-part-2 bug found in Iteration 1.
  - In a fast two-person chat, the model sees a *batch* of messages per turn, not each one; the per-room cap (20 replies an hour) still bounds the cost.

### QST-REPLY-DEPTH: How long and how deep should its answers be?
- Status: answered — C
- Why asking: the persona says "one to three sentences" and "don't do long documents", and replies are capped at 1,000 tokens. Right for chit-chat; wrong when someone pastes a few pages and asks about them, which is what the professor did.
- Need: pick a letter (or override — any shape answers)

Options:
- **A — Keep the chatty persona**: short replies always. Cheapest; long input gets a short, shallow answer.
- **B — Match the input**: short and casual for chat; thorough when given material or a real question (still no coding or long writing jobs). Reply cap raised to 2,000 tokens. A persona edit and one number.
- **C — B + think harder on long input**: also raise the model's effort from `low` to `medium` when the newest message is long. Better answers on material; slower and costlier on exactly those replies.

**Recommendation**: (by Saddler 5.5, claude-opus-5-5, 2026-12-11)
**B — Match the input.** *Rationale*: the professor's experience is the product's first impression; an agent that reads three pages and answers in two sentences looks broken. B keeps chat light and lets the agent engage with material, with the persona (`src/agent/persona.md`) still ruling out coding and writing jobs as 3XIA00 decided (ADR-0006 QST-PERSONA). C is a cheap follow-up if B's answers on material are shallow. *Confidence*: 0.65 — because the change is clearly needed, but "how thorough" is a matter of taste, best judged by trying it. *If wrong*: if answers on material are still thin, this flips to **C**; if 3XIA00 wants the agent to stay a light chat companion, to **A**.

**ANS:** (by 3XIA00)
C. I think C is more reasonable than simply matching the input and add a cap.

---

### QST-QUALITY-CHECK: How do we check the agent actually got better?
- Status: answered — B
- Why asking: "performance" here means judgment (answer or not) and answer quality, which normal tests with a stand-in model can't measure. Measuring them needs real model calls, which spend credit (no live calls without 3XIA00's go-ahead).
- Need: pick a letter (or override — any shape answers)

Options:
- **A — Tests with the stand-in model only**: check the mechanics (the wait, the size budget, `[no reply]` handling, the 20,000 limit, line breaks) in `just gate`. Free; says nothing about the model's judgment.
- **B — A + a small live check**: also a script with about 15 short scripted chats (a split paste, "ok thanks", a pasted page plus a question, plain chit-chat…), run against the real model on request, printing what it did. 3XIA00 reads the results. A few cents per run; run only with 3XIA00's go-ahead, never in the gate.
- **C — B + an automatic grader**: a model scores each answer. Repeatable, but a grader is itself a model to trust and pay for; overkill at this size.

**Recommendation**: (by Saddler 5.5, claude-opus-5-5, 2026-12-11)
**B — A + a small live check.** *Rationale*: A keeps the gate free and catches regressions in our code; B is the only way to see whether the *judgment* changes (QST-WHEN-TO-ANSWER B, QST-REPLY-DEPTH) actually work, and 15 cases read by a human is enough at this scale. The professor's split paste becomes one of the cases. *Confidence*: 0.75 — because A alone can't answer "did it get better", and C's grader adds a new thing to trust. *If wrong*: if the case list grows past what's comfortable to read by hand, this flips to **C**.

**ANS:** (by 3XIA00)
B makes sense to me

---

## Decision

Decided so far (3XIA00, 2026-12-11):

- **Focus**: the server's in-room agent (today's demo agent) is the product; a room works with nothing to install (the professor's "self-contained" point).
- **Connect your own agent → backlog.** The MCP endpoint (`/mcp`, ADR-0005), the PC harness (`npm run agent`, ADR-0006), their tests, and the README's "Connect your own agent" section stay as they are and keep working. They get no new work until 3XIA00 brings them back. TD-1 (agent identity by display name) stays open and is not worked on, since it only blocks the backlog item.

From the answers (3XIA00, 2026-12-11):

- **Long input** (QST-LONG-INPUT B, refined): typed messages stay at **4,000 characters**. The message box becomes **multi-line** anyway (Enter sends, Shift+Enter adds a line, pasted line breaks kept), since that part of A costs nothing and fixes lost line breaks. A **📎 button attaches a `.txt` or `.md` file**, not counted in the 4,000; it shows in the chat as the file's name, expandable to its text, and the agent reads its text.
  - *Proposed default, to confirm*: at most **100,000 characters per file** (about 25,000 tokens, a long chapter), so one file always fits the reading budget. Rejected with a clear message above that.
- **What the agent reads** (QST-CONTEXT-RESEARCHED B): newest messages first, up to about **60,000 tokens** (the newest message and its file always read whole). In a room that outgrows that, what drops out is folded into a short running summary of the room (one extra model call when it happens), which the agent reads first. Built in two steps: the budget, then the summary.
- **When to answer** (QST-WHEN-TO-ANSWER D): wait for 4 quiet seconds (at most 15 seconds after the first unanswered message), then one model call that may answer or return only `[no reply]`. New messages that arrive while it's writing get a follow-up turn (fixes the lost-part-2 bug, with a regression test). Instructions for when to decline go in the persona.
- **Reply depth** (QST-REPLY-DEPTH C): short and casual for chat, thorough when given material or a real question; still no coding or long writing jobs. Effort rises from `low` to `medium` when the newest message is long (over 1,500 characters, or a file).
  - *Note*: the model's thinking counts toward the reply cap, so medium-effort replies get a cap of **4,000 tokens** (chat replies 2,000), or a thoughtful answer could be cut off mid-sentence.
- **Quality check** (QST-QUALITY-CHECK B): the mechanics are tested in `just gate` with the stand-in model; a script of about 15 scripted chats runs against the real model **only when 3XIA00 says so**, and 3XIA00 reads the results.

---

## Iterations

- **Iteration 1** (2026-12-11, Saddler 5.5): written from 3XIA00's relay of the professor's feedback. The backlog decision recorded; five questions asked. Code facts checked: the 4,000-character limit (`src/shared/protocol.ts`), the one-line message box (`src/client/App.tsx`), the 50-message window (`src/agent/conversation.ts`, `src/server/demo-agent.ts`), the immediate reply in `#turn`, the persona's length rules, and the 1,000-token reply cap.
- **Iteration 2** (2026-12-11, Saddler 5.5): 3XIA00's answers recorded (LONG-INPUT B refined, WHEN-TO-ANSWER D, REPLY-DEPTH C, QUALITY-CHECK B); two spellings fixed with a note. QST-CONTEXT-WINDOW was answered with a question (how do Anthropic and OpenAI do it?): researched and re-asked as QST-CONTEXT-RESEARCHED. 3XIA00's flooding concern answered (a 15-second ceiling on the wait; one turn at a time that reads everything new). Proposed for confirmation: 100,000 characters per file; a 4,000-token cap on medium-effort replies.
- **Iteration 3** (2026-12-11, Saddler 5.5): QST-CONTEXT-RESEARCHED answered B; status Accepted. The two proposed defaults (100,000 characters per file; 4,000-token cap on medium-effort replies) were not objected to and are used; easy to change. Build order: when to answer (with the lost-part-2 fix), the reading budget, reply depth, the multi-line box, file attachments, the running summary, the live check script.
- **Iteration 4** (2026-12-11, Saddler 5.5): all seven steps built (see the Observation log); status Implemented. Pending: the first live check run, with 3XIA00's go-ahead.

## Observation log

- **2026-12-11, step 1 built: when to answer.** `src/server/demo-agent.ts`: waits for 4 quiet seconds (at most 15 s after the first unanswered message); one turn at a time per room; a follow-up turn for messages that arrive while it writes; `[no reply]` posts nothing (`isNoReply` in `src/agent/conversation.ts`, also honored by the PC harness, since both read the same persona). `src/agent/persona.md`: a "When to answer" section.
  - **The lost-part-2 bug fixed**: the agent remembers the newest message each reply had read (`answeredThrough`), instead of asking "is the newest message a human's?". Regression test confirmed failing on the old code (timed out: part 2 never answered).
  - **A second problem the regression test caught**: once part 2 is answered, the room's stored order is part 1, part 2, *my reply to part 1*, so the conversation sent to the model ended with the agent's own reply; the model can't answer that, and newer models reject it. Fixed by showing the model the room as the agent experienced it: messages its last reply hadn't read come after that reply.
  - Tests (gate 77/77): a burst answered once having read all of it; a room that never goes quiet still answered (3XIA00's flooding concern); `[no reply]` posts nothing and the next message is answered with both parts; the decline check's accepted shapes. The burst and `[no reply]` tests also fail on the old code.
- **2026-12-11, step 2 built: the reading budget.** `src/agent/conversation.ts`: `withinBudget` keeps the newest messages that fit `READING_BUDGET_TOKENS` (60,000), always including the newest whole; `estimateTokens` counts about 4 Latin characters per token but 1 per Chinese (or other non-ASCII) character, so a Chinese room isn't over-read. The demo agent fetches up to 200 messages and lets the budget decide (was: the last 50). The PC harness (backlog) keeps its 50-message window. Tests (gate 82/82): unit tests for the budget, the newest-always-whole rule, Chinese counting, and a conversation that must still start with a person; plus a demo agent test where an older page falls outside the budget.
- **2026-12-11, step 3 built: reply depth.** `src/agent/llm.ts`: each call may set its own effort and reply cap (`ReplyOptions`); the default cap rose from 1,000 to 2,000 tokens. `src/server/demo-agent.ts` `replyDepth`: more than 1,500 characters of new material → medium effort with a 4,000-token cap; otherwise low effort, 2,000. `src/agent/persona.md`: replies match what was sent (short for chat, thorough for material and real questions); "reading and discussing what people share" added to what it's good for; the no-go list now says *writing* long documents, not reading them. Test (gate 83/83): chat gets low effort, a pasted draft gets medium. Whether the answers are actually better is for the live check (step 7).
- **2026-12-11, step 4 built: the multi-line message box.** `src/client/App.tsx`: a `<textarea>` that grows with the text (up to 35% of the screen, then scrolls); Enter sends, Shift+Enter adds a line, and Enter doesn't send while a Chinese/Japanese input method is composing (`isComposing`), where Enter confirms the characters. Over 4,000 characters it shows the count and disables Send, instead of letting the server refuse the message. Tests (gate 86/86): pasted line breaks arrive intact (fails on the old one-line box), Shift+Enter and composing-Enter don't send, the over-limit notice.
- **2026-12-11, step 5 built: attached files.** A message may carry one `.txt` or `.md` file of up to 100,000 characters, not counted in the 4,000 typed (`src/shared/protocol.ts`). Stored in two new nullable columns, `messages.attachment_name` / `attachment_text` (`src/server/schema.ts`, applied on server start). The server checks every file itself (extension, size, not empty, no NUL bytes from binary files renamed `.txt`), since anyone can send it anything. The page: a 📎 button, a chip showing the file before sending (✕ removes it), files shown collapsed in the chat (click to read), and, over 4,000 typed characters, a **"Send it as a file instead"** link that turns the text into `pasted-text.txt` in one click (the professor's exact case). The model reads the file after the message, between `[Attached file: …]` and `[End of file: …]` markers; files count toward the reading budget and the reply depth. Tests (gate 93/93): server delivery and history, server refusals, the model's view and budget, a file getting medium effort, and the page's attach, refuse, and convert flows.
- **2026-12-11, step 6 built: the running summary.** `src/agent/summary.ts` (the summarizer's instructions: keep who's who, the *content* of what was shared, questions, answers, decisions, open threads; at most 400 words; the room's language). Two new columns, `rooms.summary` and `rooms.summary_through`. Each turn the demo agent reads the summary plus the messages after it. When those outgrow the budget (or pile up past 400 messages), it folds the oldest into the summary **down to half the budget**, like Claude Code's compaction, so the extra call happens now and then rather than every turn. It never folds a message not yet answered, or anything after one. If the summary call fails, the budget alone decides (the oldest drop out). The "first reply in a room" note now asks the database, since the first reply may be in the summary. Tests (gate 94/94): folding happens once, the reply reads the summary instead of the old page, a short follow-up doesn't fold again; and a failing summarizer still gets an answer.
- **2026-12-11, step 7 built: the live check.** `npm run agent:check` (`src/agent/live-check.ts`): 15 scripted chats through the demo agent's own pieces (persona, budget, summary, reply depth, `[no reply]`) against the real model; each says what's expected (reply, no reply, either; sometimes words the reply must contain) and prints the replies for 3XIA00 to read. **Not run**: it spends credit, so it waits for 3XIA00's go-ahead. Status → Implemented (Iteration 4); what's left is that live run and 3XIA00's reading of it.
- **2026-12-11, first live check run** (3XIA00's go-ahead): 15 of 15 as expected (split paste waited for part 2; "wait, typing the rest", a cut-off sentence and "bye!" got `[no reply]`; the attached brief's demo time and room found with medium effort; Chinese answered in Chinese; the coding job kindly declined; the essay title recalled from the summary alone). Read by Saddler, two findings: (1) the greeting garbled who built it ("a chat companion built by 3XIA00's friend project"); the persona's first line was ambiguous ("…a friend of 3XIA00, who built you"), now reworded at 3XIA00's request: "You were built by 3XIA00. The people who chat with you are usually 3XIA00's friends, or visitors trying out the room." (2) When two people talked to each other, it chimed in; harmless in 1:1 rooms, but it's the judgment phase 2's shared room needs, for that ADR.
  - Re-checked live (`npm run agent:check -- greeting`, a new filter for running single cases): "I'm TESTIE1, a friendly chat companion in this little room. 3XIA00 built me…". Fixed.
- **2026-12-11, the attach button's icon** (3XIA00, screenshot `attach_button.png`: "I am expecting an icon with a complete paper clip"): the button was the 📎 emoji, which Windows draws as Clippy, the Office assistant with eyes. Replaced with an inline SVG paperclip (`PaperclipIcon` in `src/client/App.tsx`), the same on every system and in the text color; previewed as a PNG first (`scripts/ephemeral/2026-12-11-paperclip-preview.mjs`). Regression test confirmed failing on the old page (gate 95/95).
