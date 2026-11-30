<!-- adr template version: "adr 3.12.0" -->
<!--
adr teaching map: the example is not the teaching — these are the up-links from this file to what teaches its form; load them rather than winging it. (Sibling: the template-version marker dates the mold this file was minted from.)
  skill: adr-authoring
  mcp: adrs4ai
  plugin: adr@adrs4ai
-->

# Demo Agent So Visitors Can Try It, With an Owner Switch

- **Date**: 2026-11-30
- **Iteration**: 5
- **Status**: Accepted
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
- Status: answered — B, plus: the demo agent leaves a room once someone's own agent connects there, and that behavior is itself switchable
- Why asking: The original ask was "users connect their own agent", but the real goal is that a recruiter can *try it*. The options differ by an order of magnitude in effort and in who could actually use them.
- Need: pick a letter (or override — any shape answers)

Options:
- **A — Bring your own agent**: visitors get per-agent tokens and run an agent on their machine. Large work (TD-1, token issuing, binding, limits, packaging); usable by developers only.
- **B — Demo agent in new rooms, plus a "connect your own agent" guide**: the server-hosted demo agent answers in rooms created while the switch is on; the README explains how an engineer's own agent would connect over MCP (today, with an owner-issued token). Medium work; anyone can try it.
- **C — 3XIA00's own agent joins every new room**: the PC harness listens to many rooms (the per-room listeners idea from ADR-0005). Medium work; works only while the PC is on; ends one-agent-one-room for 3XIA00's agent.

**Recommendation**: (by Saddler 5.5, claude-opus-5-5, 2026-11-30)

**B — Demo agent + guide.** *Rationale*: B is the only option a non-developer can use with zero setup, which is the stated goal. The guide keeps the real MCP architecture visible to technical readers, which is what shows the multi-agent design. A is the platform's right next step (phase 2), but it doesn't help anyone *try* the site. C depends on the PC being on, so "HR clicks the link on a Tuesday afternoon" works only by luck. *Confidence*: 0.8 — because B maps directly onto "HR can actually try it out", and its cost risk is handled by the switch and caps. *If wrong*: if the audience is mainly engineers who'd want to plug in their own agent, this flips to **A**.

**ANS:** (by 3XIA00)
B. Just one thing to add. Once user's own agent is connected, disconnect the demo agent to avoid agent-to-agent conversation. (But make this switchable so if later I think there is no need to disconnect immediately, we can quickly disable this function)

---

### QST-DEMO-SWITCH: How does 3XIA00 turn the demo agent on and off?
- Status: answered — B, after a re-ask with worked examples (3XIA00's first reply asked for examples and ruled out C)
- Why asking: 3XIA00 asked for "a switch for me so that I can turn the agent on and off in the server", to avoid unnecessary cost. The options differ in how fast a flip takes effect and how it's protected.
- Need: pick a letter (or override — any shape answers)

Options:
- **A — Render environment variable** (`DEMO_AGENT=on/off`): no new code for the switch. Flipping it means editing the setting on Render's dashboard, which restarts the server (about a minute, and every open chat disconnects).
- **B — Admin switch stored in the database**: a protected endpoint (and a tiny admin page at `…/#/admin`) that only works with a secret `ADMIN_TOKEN` (set on Render, like `AGENT_TOKEN`). Flipping is instant, needs no restart, and survives restarts because it's stored in Neon. Also flippable with one `curl` command.
- **C — Only the OpenRouter key** *(ruled out by 3XIA00)*: no switch in our code; 3XIA00 disables the key, or sets its credit limit to $0, on OpenRouter's dashboard. The demo agent then fails every call and posts nothing. Crude, and visitors see silence rather than "resting".

**Worked examples** (added 2026-11-30, at 3XIA00's request). Scenario: *a recruiter emails "I'd like to try your project this afternoon", so you turn the demo agent on, and off again in the evening.*

**With A (a setting on Render):**
1. Open dashboard.render.com → your service `my-first-ai-harness` → **Environment**.
2. Find `DEMO_AGENT`, change `off` to `on`, click **Save changes**.
3. Render **restarts the server** to apply it, which takes about a minute. During that minute the site can't create rooms, and anyone chatting right then sees "Disconnected".
4. Done; new rooms now get the demo agent. In the evening, repeat with `off`, which means another restart.
- Setup needed once: nothing beyond adding the `DEMO_AGENT` setting.
- What "is it on?" looks like: you look at the Environment page.

**With B (an admin switch):**
1. Open `https://3xia00.github.io/my-first-ai-harness/#/admin`, on your laptop or phone.
2. The first time, the page asks for your **admin password** (`ADMIN_TOKEN`) and remembers it in that browser.
3. The page shows something like:
   ```
   Demo agent:  OFF        [ Turn on ]
   Leave rooms when a real agent joins:  ON   [ Turn off ]
   Demo replies today:  0 / 300
   ```
4. Click **Turn on**. It takes effect **immediately**: no restart, nobody disconnected. In the evening, click **Turn off**.
- Optional, from a terminal instead of the page:
  `curl -X POST https://my-first-ai-harness.onrender.com/api/admin/demo-agent -H "Authorization: Bearer <ADMIN_TOKEN>" -d '{"enabled":true}'`
- Setup needed once: add `ADMIN_TOKEN` (a long random password, made like `AGENT_TOKEN`) to Render's Environment.
- Without the password, the page and the endpoint refuse everything, so visitors can't flip it.

**The difference in one line**: A is a setting you change on Render's website, and each flip restarts the server. B is a switch on your own site, flipped instantly with a password. B also gives a natural home to the second switch from QST-DEMO-SCOPE ("leave rooms when a real agent joins") and to the daily usage count from QST-DEMO-CAPS.

**Recommendation**: (by Saddler 5.5, claude-opus-5-5, 2026-11-30; rationale updated the same day after QST-DEMO-SCOPE's answer added a second switch)

**B — Admin switch in the database.** *Rationale*: B is what "a switch for me" means: instant, no restart, no dashboard hunting, and the page can tell visitors honestly that the agent is resting. A's restart drops every open chat (the very thing ADR-0008 is about). Your QST-DEMO-SCOPE answer adds a *second* switch ("leave rooms when a real agent joins", which you want to toggle quickly), so with A, every toggle of either switch is a server restart. With B, both live on one page next to today's usage count. The OpenRouter key's monthly credit limit (QST-DEMO-CAPS A: $5) remains the hard ceiling if our code had a bug. *Confidence*: 0.8 — because B is a small, standard pattern (a token-protected flag), and the backstop covers its failure modes. *If wrong*: if you'd rather have zero new attack surface on the public server, this flips to **A**, with the restart as the price.

**ANS:** (by 3XIA00)
B. This is more automatic and efficient for both me and any potential user.

---

### QST-DEMO-CAPS: What limits should the demo agent run under?
- Status: answered — A (20/room/hour, 300/day, $5/month key limit), plus: tell visitors about the limit when a conversation starts, once per room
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

**ANS:** (by 3XIA00)
A. This is a reasonable amount. I think we should notify the users about this rate limit once they start the first conversation. (once per room instead of once per person)

---

## Decision

**Decided so far (3XIA00, 2026-11-30)**:
- **Scope** (QST-DEMO-SCOPE B): the server-hosted demo agent, plus a "connect your own agent" README guide.
  - **New rule from the answer**: *"Once user's own agent is connected, disconnect the demo agent to avoid agent-to-agent conversation. (But make this switchable…)"* So when an MCP agent joins a room, the demo agent **leaves** that room (stronger than the proposed "stay silent").
  - This behavior has its own owner switch, **"leave rooms when a real agent joins"**, default **on**.
  - *Doubt recorded*: with that switch **off**, two agents share a room and nothing stops them answering each other. The QST-DEMO-CAPS limits then become the only brake, until ADR-0001 QST-REPLY-LOOPS's server-side backstop exists.
- **Caps** (QST-DEMO-CAPS A): 20 replies per room per hour, 300 per day across all rooms, and a $5/month credit limit on the OpenRouter key (set by 3XIA00 on OpenRouter's dashboard).
  - **New rule from the answer**: tell visitors about the limit **once per room**, when the conversation starts. The demo agent's first reply in a room carries a short note, e.g. *"(Demo agent: I can reply up to 20 times an hour here.)"*

- **Switch** (QST-DEMO-SWITCH B, *"more automatic and efficient for both me and any potential user"*): an admin page at `…/#/admin` and endpoint `/api/admin/settings`, protected by `ADMIN_TOKEN`. It holds both switches (demo agent on/off, default **off**; leave rooms when a real agent joins, default **on**) and shows today's demo usage. The settings live in Neon, so they're instant and survive restarts.

**Implementation notes** (Saddler 5.5):
- The demo agent listens to a *server-wide* message event (not one subscription per room), so it keeps working across restarts without re-subscribing.
- Its identity is its configured name (`DEMO_AGENT_NAME`, default `"<AGENT_NAME> (demo)"`), extending TD-1.
- The persona is the same `src/agent/persona.md`, read at startup.
- The model code is reused from `src/agent/` (`buildConversation`, `openRouterReplier`).
- `OPENROUTER_KEY` and `ADMIN_TOKEN` are added to Render's settings by 3XIA00.

---

## Open Follow-ups

- [x] *(Done 2026-11-30, README "Connect your own agent".)* If QST-DEMO-SCOPE = B: a README section, "Connect your own agent", for engineers (MCP endpoint, tools, notification flow; token issued by 3XIA00 on request until TD-1 is done).
- [ ] Concern: `OPENROUTER_KEY` moves onto Render for the demo agent. It's a server-side secret (never sent to browsers), but the key's credit limit (QST-DEMO-CAPS) becomes the real safety net.
- [ ] Future: QST-DEMO-SCOPE A (bring your own agent) is the natural phase-2 platform work; it pays off TD-1.

---

## Iterations

### Iteration 1 (2026-11-30)
- Trigger: 3XIA00 asked how much work it would take for visitors to try it with their own agent, then asked for this ADR plus an owner on/off switch
- Contributors: 3XIA00 (goal, switch idea), Saddler 5.5 (options, design, three questions)
- Changes: initial draft
- Outcome: Draft

### Iteration 2 (2026-11-30)
- Trigger: 3XIA00 answered QST-DEMO-SCOPE (B + leave-on-real-agent, switchable) and QST-DEMO-CAPS (A + once-per-room limit notice), and asked for examples on QST-DEMO-SWITCH (C ruled out)
- Contributors: 3XIA00 (answers, two new rules), Saddler 5.5 (folding in, worked examples)
- Changes: Decision partly filled. QST-DEMO-SWITCH re-asked with step-by-step examples for A and B: 3XIA00's request moved from the ANS slot to the Status annotation (the ANS slot holds answers only), and the recommendation's rationale was updated for the second switch.
- Outcome: stays Draft; one question open

### Iteration 3 (2026-11-30)
- Trigger: 3XIA00 answered QST-DEMO-SWITCH (B)
- Contributors: 3XIA00 (answer), Saddler 5.5 (Decision, implementation notes)
- Changes: Decision completed
- Outcome: Draft → Accepted

### Iteration 4 (2026-11-30)
- Trigger: implemented
- Contributors: Saddler 5.5
- Changes: built in `src/server/demo-agent.ts`, `settings.ts`, the admin and status endpoints in `app.ts`, `src/client/Admin.tsx`, and the room-page "resting" note. Three points beyond the design:
  1. **Joins lazily**: the demo agent serves *any* room without a real agent when a human writes there, not only rooms created while the switch was on. Simpler, and it covers rooms made before the switch was flipped. It still never moves into a room where a real agent is.
  2. **A bug caught by its own tests**: option defaults written as `{ defaults, ...options }` let an explicit `undefined` replace the default, which **silently disabled the cost cap**. Fixed with `??` per field, also in `AgentHarness`; regression test in `demo-agent.test.ts`.
  3. **A mutation check that first "survived"**: removing the switch check at the event handler alone left the "off by default" test passing, because a second check after the model call still blocked the reply. Removing all three checks made it fail, so the test is sound and the design has defense in depth.
- **Tests**: 7 new (switch default off, admin auth and toggle, persistence across restart, leave-on-real-agent on/off, never answers agents, per-room cap notice, defaults regression). Gate: 30/30.
- **3XIA00's deploy steps**: add `OPENROUTER_KEY` and `ADMIN_TOKEN` to Render; set the key's monthly credit limit ($5) on OpenRouter; open `#/admin` to switch it on.
- Outcome: stays Accepted

### Iteration 5 (2026-11-30)
- Trigger: 3XIA00 reported (screenshot `agent_resting_notification`) that a room opened while the demo agent was off kept showing "The demo agent is resting" after the switch was turned on, while `/api/status` on the live server already said `{"demoAgent":true}`.
- Contributors: 3XIA00 (bug report), Saddler 5.5 (fix, regression test)
- Changes:
  - **Cause**: the room page fetched `/api/status` once on load and never again.
  - **Fix**: the demo status now arrives with `joined`, and every owner change is pushed to open rooms over their WebSocket (`status` event; `expiry` too, so the header label follows a changed expiry setting).
  - **Regression test** (`App.test.tsx`): the page shows "resting", the owner flips the switch on, the note disappears without a reload, and comes back when flipped off.
  - **The test first failed for the wrong reason**: the page's `fetch("/api/status")` threw in jsdom, because Node's fetch doesn't resolve relative URLs as a browser does, so the note never appeared at all. The test now resolves relative URLs the way a browser does, and fails exactly as the screenshot shows before the fix. This is the same lesson as the vignette *The Stub That Agreed With the Bug*: a test environment that differs from the browser can hide or fake the bug under test.
- Gate: 37/37.
- Outcome: stays Accepted

---

## Links

- Hosted-agent fallback: [ADR-0003 QST-AGENT-HOSTED](0003-step-1-shareable-web-chat-with-my-agent.md); phase-1 "no limits": ADR-0003 QST-ACCESS-COST
- Reused harness pieces: [ADR-0006](0006-m3-the-agent-harness.md); reply loops: [ADR-0001 QST-REPLY-LOOPS](0001-harness-scope-what-are-we-building.md)
- Per-agent tokens: TD-1 in [`docs/TECHNICAL-DEBT.md`](../TECHNICAL-DEBT.md)
