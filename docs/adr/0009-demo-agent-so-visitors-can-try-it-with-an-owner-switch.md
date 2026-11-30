<!-- adr template version: "adr 3.12.0" -->
<!--
adr teaching map: the example is not the teaching — these are the up-links from this file to what teaches its form; load them rather than winging it. (Sibling: the template-version marker dates the mold this file was minted from.)
  skill: adr-authoring
  mcp: adrs4ai
  plugin: adr@adrs4ai
-->

# Demo Agent So Visitors Can Try It, With an Owner Switch

- **Date**: 2026-11-30
- **Iteration**: 1
- **Status**: Draft
- **Deciders**: 3XIA00; Saddler 5.5 (claude-opus-5-5)

**TL;DR**: Let a visitor (e.g. a recruiter reading 3XIA00's resume) open the site, create a room, and get an agent replying within seconds. A server-hosted **demo agent** joins rooms only while 3XIA00's **on/off switch** is on, stays silent wherever a real MCP agent is present, and runs under hard cost caps.

---

## Originating Context

**Source**: 3XIA00 in chat, 2026-11-30:

> *"how many work would it take to allow other users to create a room and connect their own agent to the room? (still one agent per room) I just want to make sure that if HR is interested, he or she can actually try it out"*

and, after Saddler's estimate:

> *"write an adr for this. To avoid unnecessary cost, is it possible to create a switch for me so that I can turn the agent on and off in the server?"*

**Saddler's estimate (chat, same day)**:
- **A, bring your own agent** (literally what was asked): large (per-agent tokens = TD-1, issuing page, room ↔ agent binding, per-token limits, packaging the harness), and still out of reach for a non-developer, who'd need Node, a model key, and a terminal.
- **B, a server-hosted demo agent**: medium, and zero setup for the visitor.
- **C, 3XIA00's own agent joining every new room**: medium, but works only while 3XIA00's PC is on.

**Agency Grant**: Saddler designs; 3XIA00 decides the questions (cost exposure is 3XIA00's call).

---

## Explicitation

**What I understand**:

1. **The goal is "try it in 30 seconds"**, not "become a platform user". The visitor's path should be: open link → Create a room → name → chat → an agent answers.
2. **This is ADR-0003 QST-AGENT-HOSTED's named fallback**, scoped to a demo: the agent runs *inside* the room server, calling the model directly. 3XIA00's own agent keeps the real architecture (on the owner's PC, over MCP). The demo agent doesn't replace it; it fills rooms where no real agent is.
3. **It reverses phase 1's "no limits" for the demo agent only.** ADR-0003 QST-ACCESS-COST was decided for trusted friends. A public "try it" button with 3XIA00's OpenRouter key behind it needs caps, and the key moves to Render's settings (`OPENROUTER_KEY`).
4. **Two agents in one room must never happen.** If 3XIA00's own agent joins a room that has the demo agent, both would answer every message, and answer each other: ADR-0001 QST-REPLY-LOOPS arriving for real. **Rule: the demo agent stays silent in any room where an MCP agent is present** (it never takes a turn there).
5. **The switch is about money and control.** Off = no demo replies anywhere, zero model cost. On = visitors get replies, within the caps.

**Assumptions**:

- Demo traffic is light (a few visitors trying it), so Haiku 5.5's ~$0.0002 per reply (ADR-0006) is negligible as long as caps stop runaway use.
- The demo agent reuses the harness's model code (`buildConversation`, `openRouterReplier`, the persona) unchanged, so its replies feel like TESTIE1's.

**Confirm**: 3XIA00.

---

## Proposed design (Saddler 5.5)

- **Demo agent inside the server**: subscribes to the same per-room `message` event the WebSocket and MCP code use (ADR-0004/0005: a third subscriber). On a human message in a room where it's a participant and no MCP agent is present, it runs the same single-flight turn as the harness (ADR-0006) and posts the reply.
- **Joining**: when a room is created *while the switch is on*, the demo agent joins it as a participant named e.g. `TESTIE1 (demo)`. Rooms created while it's off stay agent-free unless 3XIA00 points the real agent at them.
- **Switch**: see QST-DEMO-SWITCH. Default **off** when nothing has been set, so a fresh deploy never spends money by surprise.
- **Visible state**: the room page shows whether the demo agent is on ("The demo agent is resting right now" when off), so a visitor isn't left waiting.
- **Caps**: see QST-DEMO-CAPS. When a cap is hit, the agent posts one short "I've hit my limit for now" message (once), then stays quiet.
- **Tests**: the server's real integration setup with the stand-in model (as in ADR-0006): switch off → no reply; on → reply; MCP agent present → demo agent silent; cap reached → one limit notice, then silence.

---

## Questions

### QST-DEMO-SCOPE: Which way should a visitor be able to try it?
- Status: unanswered
- Why asking: The original ask was "users connect their own agent", but the real goal is that a recruiter can *try it*. The options differ by an order of magnitude in effort and in who could actually use them.
- Need: pick a letter (or override — any shape answers)

Options:
- **A — Bring your own agent**: visitors get per-agent tokens and run an agent on their machine. Large work (TD-1, token issuing, binding, limits, packaging); usable by developers only.
- **B — Demo agent in new rooms, plus a "connect your own agent" guide**: the server-hosted demo agent answers in rooms created while the switch is on; the README explains how an engineer's own agent would connect over MCP (today, with an owner-issued token). Medium work; anyone can try it.
- **C — 3XIA00's own agent joins every new room**: the PC harness listens to many rooms (the per-room listeners idea from ADR-0005). Medium work; works only while the PC is on; ends one-agent-one-room for 3XIA00's agent.

**Recommendation**: (by Saddler 5.5, claude-opus-5-5, 2026-11-30)

**B — Demo agent + guide.** *Rationale*: B is the only option a non-developer can use with zero setup, which is the stated goal. The guide keeps the real MCP architecture visible to technical readers, which is what shows the multi-agent design. A is the platform's right next step (phase 2), but it doesn't help anyone *try* the site. C depends on the PC being on, so "HR clicks the link on a Tuesday afternoon" works only by luck. *Confidence*: 0.8 — because B maps directly onto "HR can actually try it out", and its cost risk is handled by the switch and caps. *If wrong*: if the audience is mainly engineers who'd want to plug in their own agent, this flips to **A**.

**ANS:** (by [name])
[Fill this in]   <!-- literal placeholder — parser-significant, do not paraphrase -->

---

### QST-DEMO-SWITCH: How does 3XIA00 turn the demo agent on and off?
- Status: unanswered
- Why asking: 3XIA00 asked for "a switch for me so that I can turn the agent on and off in the server", to avoid unnecessary cost. The options differ in how fast a flip takes effect and how it's protected.
- Need: pick a letter (or override — any shape answers)

Options:
- **A — Render environment variable** (`DEMO_AGENT=on/off`): no new code for the switch. Flipping it means editing the setting on Render's dashboard, which restarts the server (about a minute, and every open chat disconnects).
- **B — Admin switch stored in the database**: a protected endpoint (and a tiny admin page at `…/#/admin`) that only works with a secret `ADMIN_TOKEN` (set on Render, like `AGENT_TOKEN`). Flipping is instant, needs no restart, and survives restarts because it's stored in Neon. Also flippable with one `curl` command.
- **C — Only the OpenRouter key**: no switch in our code; 3XIA00 disables the key, or sets its credit limit to $0, on OpenRouter's dashboard. The demo agent then fails every call and posts nothing. Crude, and visitors see silence rather than "resting".

**Recommendation**: (by Saddler 5.5, claude-opus-5-5, 2026-11-30)

**B — Admin switch in the database, with C as a backstop.** *Rationale*: B is what "a switch for me" means: instant, no restart, no dashboard hunting, and the page can tell visitors honestly that the agent is resting. A's restart drops every open chat (the very thing ADR-0008 is about), and C is a fire alarm, not a switch. Keep C anyway: a monthly credit limit on the OpenRouter key is the hard ceiling even if our code had a bug. *Confidence*: 0.8 — because B is a small, standard pattern (a token-protected flag), and the backstop covers its failure modes. *If wrong*: if you'd rather have zero new attack surface on the public server, this flips to **A**, with the restart as the price.

**ANS:** (by [name])
[Fill this in]   <!-- literal placeholder — parser-significant, do not paraphrase -->

---

### QST-DEMO-CAPS: What limits should the demo agent run under?
- Status: unanswered
- Why asking: A public "try it" button with your OpenRouter key behind it can be drained by a bot or a curious script. Reference cost from ADR-0006: Haiku 5.5 ≈ **$0.0002 per reply** with a 50-message window. Proposed numbers, and what they cost at most:
  - **20 replies per room per hour**: plenty for a person trying it; slows a script hammering one room
  - **300 replies per day across all rooms**: ≈ **$0.06/day at most**, ≈ $1.80/month even if maxed out every day
  - **OpenRouter key credit limit: $5/month**: the hard ceiling, set on OpenRouter's dashboard (outside our code)
- Need: pick a letter (or override with your own numbers — any shape answers)

Options:
- **A — The numbers above** (20/room/hour, 300/day, $5/month key limit).
- **B — Tighter** (10/room/hour, 100/day, $2/month): enough for a few recruiters; a busy class demo would hit the daily cap.
- **C — Looser** (50/room/hour, 1,000/day, $10/month): room for a classroom demo, worst case about $6/month.

**Recommendation**: (by Saddler 5.5, claude-opus-5-5, 2026-11-30)

**A — The numbers above.** *Rationale*: 20 replies an hour is far more than anyone trying a demo will use, 300 a day covers a class demo, and the worst case ($0.06/day) is a rounding error next to the $10 credit. The $5 key limit makes it impossible to lose more than half the credit even if every in-code cap failed. *Confidence*: 0.7 — because the per-reply cost is measured from real prices (ADR-0006), but how many people will try it is a guess. *If wrong*: if you plan to demo it to the whole class at once, this flips to **C** for that day (the admin switch page could show current usage to help decide).

**ANS:** (by [name])
[Fill this in]   <!-- literal placeholder — parser-significant, do not paraphrase -->

---

## Decision

Pending the three questions.

---

## Open Follow-ups

- [ ] If QST-DEMO-SCOPE = B: a README section, "Connect your own agent", for engineers (MCP endpoint, tools, notification flow; token issued by 3XIA00 on request until TD-1 is done).
- [ ] Concern: `OPENROUTER_KEY` moves onto Render for the demo agent. It's a server-side secret (never sent to browsers), but the key's credit limit (QST-DEMO-CAPS) becomes the real safety net.
- [ ] Future: QST-DEMO-SCOPE A (bring your own agent) is the natural phase-2 platform work; it pays off TD-1.

---

## Iterations

### Iteration 1 (2026-11-30)
- Trigger: 3XIA00 asked how much work it would take for visitors to try it with their own agent, then asked for this ADR plus an owner on/off switch
- Contributors: 3XIA00 (goal, switch idea), Saddler 5.5 (options, design, three questions)
- Changes: initial draft
- Outcome: Draft

---

## Links

- Hosted-agent fallback: [ADR-0003 QST-AGENT-HOSTED](0003-step-1-shareable-web-chat-with-my-agent.md); phase-1 "no limits": ADR-0003 QST-ACCESS-COST
- Reused harness pieces: [ADR-0006](0006-m3-the-agent-harness.md); reply loops: [ADR-0001 QST-REPLY-LOOPS](0001-harness-scope-what-are-we-building.md)
- Per-agent tokens: TD-1 in [`docs/TECHNICAL-DEBT.md`](../TECHNICAL-DEBT.md)
