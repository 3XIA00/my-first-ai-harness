<!-- adr template version: "adr-madr 3.12.0" -->
<!-- kept in deliberate homage to MADR — Markdown Architectural Decision Records, the lineage this template family descends from. This is the simple-decisions form: use it when a decision needs recording, not discussion. The deliberation-native form is adr.md. Mint with `just adr "<title>" madr`. (Ruling: QST-MADR-FATE, 2026-08-13 — "keeping the template, acknowledging it, is good form.") -->
<!-- A question is legal here: when a simple decision still carries ONE open question, add a `### QST-<ID>: …` heading with its own `- Status:` line (under an "Open question" section if you like) — parsers and the ADR Manager read it identically in both molds (field-proven: a founding seat's MADR question was answered through the extension within the hour). Two or more questions sharing an answering slot → that is adr.md's job, and the question-tours skill's. -->

# The Chat Page Reconnects and Resumes Automatically

* Status: Implemented
* Deciders: Saddler 5.5 (claude-opus-5-5) proposed; 3XIA00 decided QST-RESUME-SCOPE, "build it now", and QST-NAME-PREFILL
* Date: 2026-11-24 (built 2026-12-01; last-name button 2026-12-04)

**TL;DR**: When the chat connection drops (server restart or sleep, frozen background tab, laptop sleep, network change), the page reconnects by itself with backoff and **resumes as the same participant**, fetching anything it missed, instead of showing "Disconnected. Reload the page to rejoin."

Technical Story: 3XIA00 (chat, 2026-11-24): leaving the deployed room open and unattended for "definitely longer than 10 minutes" ended in "Disconnected" plus a reload reminder above the input box, with the agent running but idle. Not seen on localhost (M1).

## Context and Problem Statement

M1 (ADR-0004) treated a dropped connection as the end: show "Disconnected", ask for a reload. That was fine on localhost, where connections never drop. In production they do.

**Diagnosis, 2026-11-24**: a probe (`scripts/ephemeral/2026-11-24-ws-idle-probe.mjs`) held a silent WebSocket to the Render server for **20 minutes without being cut**. That **falsifies** the first hypothesis (Render's proxy closes idle connections), so a heartbeat alone would not fix this. The remaining causes are **server restart/sleep** (Render "might restart a Free web service at any time") and **browser-side drops** (Chrome freezing or discarding background tabs, laptop sleep, Wi-Fi changes). These can't be prevented from our side, only recovered from.

A naive reconnect (open a new socket, send `join` again) would add a **second participant** with the same name, and the friend's earlier messages would stop showing as "mine". So reconnecting needs **resume**: the page must come back as the participant it already is.

## Decision Drivers

* Recover from every cause above, not just one.
* No duplicate participants, and history and "mine" stay correct across a reconnect.
* No messages lost while disconnected.
* Resuming must not let one visitor take over another's identity.

## Considered Options

* **Heartbeat only** (server pings every ~30 s): ruled out by the probe; it fixes none of the remaining causes.
* **Reconnect + new join**: simplest, but creates duplicate participants.
* **Reconnect + resume** ✔

## Decision Outcome

Chosen: **reconnect + resume**:

* **Protocol**: `join` gains an optional `participantId`. If it names an existing **human** participant **in that same room**, the server reuses it (no new row), which is the same idea the agent already uses for re-joining (ADR-0005). Otherwise `join` behaves as before. Participant ids are random UUIDs, as unguessable as room links, so knowing one already implies being that visitor.
* **Page**: remembers its participant id (scope: QST-RESUME-SCOPE). When the socket closes unexpectedly, it shows "Reconnecting…" (not "Reload"), retries with backoff (1 s, 2 s, 4 s… up to 30 s, plus "Waking up the server…" when slow), and re-sends `join` with the remembered id. The `joined` reply carries the full recent history, which replaces the page's list, so anything missed while disconnected appears.
* **Name screen** (QST-NAME-PREFILL = A, refined twice by 3XIA00): the browser also remembers the last name used in any room, and the screen offers one **"Continue as …" button per name**, above an empty name box for anything else:
  - a room you're new to (including one you just created): "Continue as <last name>", which joins as a new participant under it;
  - a room you've been in, with the same name: "Continue as <that name>", which resumes you;
  - a room you've been in under a different name: both buttons, "Continue as <room name>" (resumes you) and "Continue as <last name>" (a new participant).
  - The box always starts empty. *(Until 2026-12-04 evening the last name was filled into the box instead; replaced at 3XIA00's request.)*
* **Several identities in one room** (QST-ROOM-IDENTITIES = B): the browser keeps **every** identity it has used in a room (newest first, up to 10), not just the latest:
  - a "Continue as …" button for each of the newest 3 names, each resuming that participant;
  - the last name used anywhere gets its own button only if this browser hasn't used it in the room;
  - **typing** a name this browser used in the room (any of the 10, case ignored) resumes that participant instead of making a second one with the same name;
  - matching uses only the ids this browser saved; typing someone else's name never takes them over.
  - Identities saved before this change (one per room, under the old key) are still read.
* **Also on**: the browser's `online` event (network back) and the tab becoming visible again (`visibilitychange`), so a frozen tab reconnects the moment someone looks at it.
* **Tests**: a regression test for the report (the server drops every connection → the open page reconnects on its own, shows no "Reload", stays a single participant, and sees a message posted while it was disconnected). Plus a server test that a resume can't take over a participant from a *different* room.

### Positive Consequences

* The friend never has to reload; restarts and sleeping tabs heal themselves.

### Negative Consequences

* A small protocol change (`join.participantId`) that M3's agent doesn't use (it has its own MCP re-join).

## Open question

### QST-RESUME-SCOPE: How long should the page remember who you are in a room?
- Status: answered — B (this browser, per room), refined: when a link is opened, the page offers the remembered identity (if any) **alongside** the name box, so the visitor chooses to continue or start fresh. Answered 2026-12-01 while the fix was deferred; whether to build it now is open (see Observation log).
- Why asking: To resume after a drop, the page must remember its participant id. Where it's stored decides what happens when your friend **closes the tab and opens the link again later**. Today they get the "Your name" prompt and become a new participant, and their earlier messages show as someone else's.
- Need: pick a letter (or override — any shape answers)

Options:
- **A — This tab only** (`sessionStorage`): reconnects within the open tab resume; closing the tab and reopening the link asks for a name again, as today.
- **B — This browser, per room** (`localStorage`): also survives closing the tab. Reopening the same room link skips the name prompt and continues as the same person, so earlier messages still show as "mine". A "Not you? Change name" link lets someone else on the same computer start fresh.
- **C — No memory; resume only while the page stays open**: the id lives only in the page's memory; a reload starts over. Simplest; handles server restarts and network blips, but not a tab the browser discarded (a discarded tab *reloads* when you return to it).

**Recommendation**: (by Saddler 5.5, claude-opus-5-5, 2026-11-24)

**B — This browser, per room.** *Rationale*: Phase 1 is a friend's private 1:1 room, and the natural way to come back to it is clicking the same link again, maybe tomorrow. B makes that feel like returning to a conversation instead of joining a stranger's. It also covers the case C misses: Chrome *discarding* a long-idle background tab, which reloads the page when you click back to it, plausibly part of what you saw. A covers that too, but not "closed the tab, came back later". *Confidence*: 0.7 — because B fits the 1:1-room model well, but shared computers (a friend using a lab machine) make "remembered" slightly surprising; the "Not you?" link is the mitigation. *If wrong*: if friends often use shared computers, this flips to **A**.

**ANS:** (by 3XIA00)
B. I am thinking remember by broswer, so when you click a link, there will be exist identity showing(if any), but also the input box in case user want to use a new one.

---

### QST-NAME-PREFILL: Should the name box be filled in with the last name you used, in any room?
- Status: answered — A, refined: where the room's remembered name differs from the last name used anywhere, show both. Built 2026-12-04; then, at 3XIA00's request the same day, the last name became its own "Continue as …" button instead of filling the box (Observation log).
- Why asking: 3XIA00 (Huddo room, 2026-12-03) reported a friend's name "did not show up" when he joined 3XIA00's room. It wasn't a bug: it was his first time in that room, and names are remembered **per room** (QST-RESUME-SCOPE = B). 3XIA00 then said: "I do prefer the name box filled in with the last name used in any room. Typing everytime joining a new room is a bit boring." This question records that as a decision, with the details it needs.
- Need: pick a letter (or override — any shape answers)

Options:
- **A — Fill in the last name, only in rooms you're new to**: the browser also remembers the last name you used anywhere. In a room where you've never been, the name box starts filled with it; you can press Join or change it. You join as a **new participant** under that name (participants belong to one room). In a room where you *have* been, nothing changes: "Continue as …" stays the way back, and the box stays empty, so pressing Enter can't make a second "you" with the same name whose old messages aren't "mine".
- **B — Fill in the last name everywhere**: as A, but the box is also filled in rooms where "Continue as …" is shown. Same behavior every time, but in a room you've been in, pressing Join instead of "Continue as …" makes a duplicate of you.
- **C — Skip the name screen**: in a new room, join straight away under the last name; changing it means a "Not you? Change name" link. Fastest, but on a shared computer (a lab machine) the next person joins as you without noticing.
- **D — Keep it as it is**: per room only; type a name in every new room.

**Recommendation**: (by Saddler 5.5, claude-opus-5-5, 2026-12-03)
**A — Fill in the last name, only in rooms you're new to.** *Rationale*: it removes the typing 3XIA00 asked about, keeps the visitor's choice on screen (the shared-computer worry from QST-RESUME-SCOPE's recommendation), and avoids the duplicate-participant trap that B opens in rooms with "Continue as …" (`src/client/App.tsx`, the name screen). It's a page-only change: one more `localStorage` key next to the per-room identity in `src/client/identity.ts`; no server or protocol change. *Confidence*: 0.75 — because the pieces are already there; the remaining doubt is whether "filled in" should also mean pre-selected text, which is a detail. *If wrong*: if friends find even one click too many, this flips to **C**.

**ANS:** (by 3XIA00, via the Huddo room, 2026-12-04)
A — Fill in the last name, only in rooms you're new to
A but I want to change a little bit. If the last name is not the same as the last used name in the room, we show both global last used name and room last used name. So that user can choose between them.

---

NOT: the last sentence of the answer above ("So that user can choose between them.") was restored on 2026-12-04 at 3XIA00's request. 3XIA00 had typed it on the Huddo home page, but Huddo's 280-character limit refused the full answer, so it was shortened to get through (ADR-0011 Iteration 10).

### QST-ROOM-IDENTITIES: When one browser has been several people in a room, which messages are "mine"?
- Status: answered — B, with a follow-up (an older name hidden by the buttons, typed in the box): answered in the Observation log
- Why asking: 3XIA00 (2026-12-04, screenshot `same_id_but_different_side.png`): joined a room as "3XIA00" and sent a message; reloaded and joined under a second name; reloaded and typed "3XIA00" again. The first "3XIA00" message now shows on the **left**, as someone else's. What happened: the page remembers **one** identity per room (`src/client/identity.ts`), so joining under the second name replaced the first 3XIA00. Typing "3XIA00" in the box then made a **new** participant who happens to share the name; the server never matches by name (`resumeHuman` matches the participant's id). So the room now has two different "3XIA00"s, and everyone else sees them as two people with the same name, too. *"I am hesitating whether this is a good result or not."*
- Need: pick a letter (or override — any shape answers)

Options:
- **A — Keep it as it is**: one remembered identity per room; a new name replaces it. Typing an old name makes a new participant with that name. Simple and predictable, but it happened to 3XIA00 within three reloads, and other people see duplicate names.
- **B — Remember every identity this browser used in the room**: the name screen shows a "Continue as …" button for each (e.g. Continue as Mina, Continue as 3XIA00). Typing a name this browser has already used here resumes that identity instead of making a new one. Only names *this browser* used are matched, by the ids it saved, so nobody can take over someone else by typing their name.
- **C — Every identity this browser used counts as "mine"**: all of them show on the right. Fixes the screenshot, but on a shared computer two different people's messages would both look like "mine".
- **D — Names are unique in a room**: the server refuses a name that another participant in the room already has ("3XIA00 is taken, continue as 3XIA00 or pick another name"). It removes duplicate names for everyone, but on its own it would have locked 3XIA00 out of the name instead of bringing the old identity back.

**Recommendation**: (by Saddler 5.5, claude-opus-5-5, 2026-12-04)

**B — Remember every identity this browser used in the room.** *Rationale*: the root cause is that the page *forgets* who this browser was (`saveIdentity` overwrites the room's entry). B stops forgetting, and makes typing your old name do what you meant, so the screenshot's sequence ends with one 3XIA00 and the first message on the right. It stays safe because matching uses the participant ids this browser saved, never a name sent to the server. And it's a page-only change, like QST-NAME-PREFILL: the server's resume (ADR-0008) already does the rest. C confuses people on shared computers. D solves a different problem (duplicates between *different* browsers) and is worth adding later if it happens. A keeps a trap that was hit in three reloads. *Confidence*: 0.75 — because the cause is confirmed in the code and B fixes it at the source, but a long list of buttons could get cluttered (I'd show the 3 most recent). *If wrong*: if duplicate names between different people turn out to be the bigger problem, this flips to **D**, or B + D.

**ANS:** (by 3XIA00, via the Huddo room, 2026-12-04)
B — Remember every identity this browser used in the room
B. Your reasoning makes sense. But here is a follow up question. Since the buttons only show 1 global last used name and 1 room last used name, What if, I first entered this room A as Name_A, then reload renamed to Name_B. Then I go to another room B and named as Name_C. Then I come back to room A. Right now, there should be 2 buttons one saying continue as Name_C(global), one saying continue as Name_B(room). The Name_A is "hidden". But I choose to use inbox to name as Name_A, is the browser able to recognize me and show the first message from Name_A to the right?

---

NOT: spelling fixed in the answer above (ADR-0011 QST-ANSWER-TYPOS B): broswer → browser. The answer arrived from the Huddo home page as 3 parts (ADR-0011 Iteration 10's split, its first live use) and was joined back by sync. At 3XIA00's request, the three names in the answer were replaced with stand-ins (Name_A, Name_B, Name_C) to keep personal names out of the public repo.

## Observation log

* **2026-12-04, QST-ROOM-IDENTITIES built** (3XIA00: B, from the Huddo home page):
  - **3XIA00's follow-up, answered**: *"is the browser able to recognize me and show the first message from Name_A to the right?"* Yes. With B, room A keeps both of its names, so the screen shows "Continue as Name_B", "Continue as Name_A" (both resume), and "Continue as Name_C" (the other room's name; new). Name_A isn't hidden, and typing "Name_A" in the box also resumes the first one, so its message is on the right.
  - `src/client/identity.ts`: a list per room (`agentRooms.identities.<room>`), with `identityNamed`, `resumeButtons`, and `otherName` over the list; the old single key is still read. `src/client/App.tsx`: one button per kept name; typing a kept name resumes it.
  - **Tests** (gate 72/72): a regression test of the screenshot's sequence plus the follow-up (confirmed failing on the previous page: only "Continue as Mina" was offered), and a test that identities saved under the old key still get their button.
  - **Not recoverable**: in the room where the bug was seen, the first "3XIA00" was already forgotten by that browser before this fix, so it stays someone else's there.
* **2026-12-04, the last name becomes a button** (3XIA00, after seeing the filled box: *"For creating room, it should like a button says continue as XXX, with a inbox for alternative. For rejoining a room, if the room last used name is different from global used name, there should be a button says continue as xxx, a button says continue as yyy, a inbox for alternative."*, with a screenshot of the "Continue as …" layout):
  - `src/client/identity.ts`: `otherName(remembered, lastName)` replaces `namePrefill`; `src/client/App.tsx`: one "Continue as …" button per name, and the box starts empty.
  - Why the filled box felt wrong: in a room 3XIA00 had just created, their name appeared already typed, which looked like browser autofill (the autofill bugs of the same day). A button says what it is.
  - **Test** (rewritten; gate 70/70): first room, no buttons; a new room offers "Continue as Mina" and joins her as a new participant; back there, one button; in room A after she became "Mina L." elsewhere, both buttons, and "Continue as Mina L." adds a new participant while "Mina" stays. Confirmed failing on the filled-box version.
* **2026-12-04, QST-NAME-PREFILL built** (3XIA00 answered from the Huddo room's home page: A, refined to show both names when they differ):
  - `src/client/identity.ts`: every join also saves `agentRooms.lastName`; `namePrefill(remembered, lastName)` gives the box's starting text (the last name, unless it equals the room's "Continue as …" name).
  - `src/client/App.tsx`: the name box starts with that text.
  - **Test** (gate 65/65): Mina joins room A; in room B the box already says "Mina" and Join works without typing; back in room B the box is empty next to "Continue as Mina"; after she joins B as "Mina L.", room A offers both "Continue as Mina" and "Mina L.". Confirmed failing on the previous code.
  - Reading of the refinement: "show both" means the "Continue as …" button plus the filled box, not two buttons.
* **2026-12-03, a "name not remembered" report**: 3XIA00 (Huddo room) reported that a friend joining 3XIA00's room didn't see his name. The live page has the per-room memory (checked in the deployed bundle); it was his first time in that room, so this is QST-RESUME-SCOPE = B working as decided. 3XIA00 then asked for the last name to carry over to new rooms; that's QST-NAME-PREFILL (open, answered from the Huddo room's home page).
* **2026-12-01, built** (3XIA00: "build it now"):
  - **Server**: `join` accepts a `participantId`, resumed only if it's a human participant of *that* room (`RoomService.resumeHuman`), otherwise a new participant.
  - **Page**:
    - The identity is remembered per room in `localStorage` (`src/client/identity.ts`).
    - The name screen offers "Continue as …" next to the name box.
    - On any drop, the page shows "Reconnecting…" (with the waking-up hint when slow) and retries with backoff (1 s → 30 s), immediately on `visibilitychange`/`online`.
    - It resumes the same participant, and `joined` replaces the message list, so missed messages appear.
    - The composer is disabled while reconnecting.
  - **Tests** (4 new; gate 41/41):
    - resume keeps one participant;
    - a foreign id can't take over anyone;
    - "Continue as …" brings back the same person, with their old messages still "mine";
    - **regression for the original report**: the server restarts under an open page, a friend writes meanwhile, and the page recovers with no "Reload", the same participant, and the missed message shown. Confirmed failing on the previous `App.tsx`.
* **2026-12-01**: 3XIA00 answered QST-RESUME-SCOPE (B, with the "continue as X, or a new name" choice on opening a link).

* **2026-11-24, first report**: deployed room left unattended "definitely longer than 10 minutes", agent running but idle → "Disconnected". Time and cause not recorded.
* **2026-11-24, second try**: room left ~30 min without sending anything → **no** disconnect. Together with the probe (20 min idle, no cut), idle time alone is not the trigger. Status stays *proposed*; the fix is built when it recurs.
* **Next time, capture** (to tell the causes apart):
  1. **The agent's terminal**: `connection lost; reconnecting` near that time means the *server* restarted or slept.
  2. **Render dashboard → the service → Events / Logs**: a deploy, restart, or "service spun down" entry with a timestamp.
  3. **The browser**: was the tab in the background, did the laptop sleep, did Wi-Fi change? Any of these, with nothing in 1 or 2, means a browser-side drop.

## Links

* Revises M1's disconnect handling ([ADR-0004](0004-m1-project-scaffold-and-humans-only-chat.md)); deployment context [ADR-0007](0007-m4-deploy-github-pages-and-render-free-tier.md)
* Same "re-join = same participant" idea as the agent: [ADR-0005](0005-m2-mcp-endpoint-for-agents.md)
* Diagnosis: `scripts/ephemeral/2026-11-24-ws-idle-probe.mjs` (outcome recorded in its header)
