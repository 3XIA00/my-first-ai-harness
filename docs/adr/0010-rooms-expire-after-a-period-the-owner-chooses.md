<!-- adr template version: "adr 3.12.0" -->
<!--
adr teaching map: the example is not the teaching — these are the up-links from this file to what teaches its form; load them rather than winging it. (Sibling: the template-version marker dates the mold this file was minted from.)
  skill: adr-authoring
  mcp: adrs4ai
  plugin: adr@adrs4ai
-->

# Rooms Expire After a Period the Owner Chooses

- **Date**: 2026-11-30
- **Iteration**: 4
- **Status**: Accepted
- **Deciders**: 3XIA00; Saddler 5.5 (claude-opus-5-5)

**TL;DR**: Today rooms live forever. Add an owner setting on the `#/admin` page, "delete rooms after N days", so old conversations (and everyone's messages in them) are removed automatically. Two questions: what the clock counts from, and the default.

---

## Originating Context

**Source**: 3XIA00 in chat, 2026-11-30: *"what happens to the rooms that I created then left? Are they still there? Is it possible to add an option to switch room expire time?"*

**Current behavior (verified from the code)**:
- Nothing ever deletes a room. `rooms`, `participants`, and `messages` rows stay in Neon's main branch indefinitely (`src/server/schema.ts`; deletes happen only in tests, on the dev branch).
- Anyone holding a room's link can reopen it, read the whole history, and keep chatting.
- Leaving only marks a participant `left_at`.

**Agency Grant**: Saddler designs; 3XIA00 decides the questions.

---

## Explicitation

**What I understand**:

1. **The motive is privacy and tidiness, not storage.** *Measured 2026-11-30* (`scripts/ephemeral/2026-11-30-storage-per-room.ts`): a typical room (≈20 messages, 4 participants) takes ≈10 KB, so Neon Free's 1 GB per project (neon.com/pricing, 2026-11-04) holds on the order of **100,000** such rooms, or ≈4,000 rooms of 500 messages. At the limit Neon blocks writes but deletes nothing. Old private 1:1 chats sitting forever behind a link are the real concern.
2. **Expiry means deletion, including messages.** The schema already cascades (`ON DELETE CASCADE`), so deleting a room removes its participants and messages in one statement. Nothing is archived; that's the point.
3. **It fits the switch page.** ADR-0009 built a password-protected owner page backed by the `settings` table; expiry is one more setting there.
4. **The free server sleeps** (ADR-0007), so a cleanup can't rely on a timer that runs at night. It runs **on startup and once a day while the server is awake** (revised from hourly, see Proposed design); a room due for deletion while the server slept is removed at the next wake-up. A visitor never sees an expired room either way, because opening the link triggers a wake-up, and the cleanup runs before the server serves anything.

**Assumptions**:
- Rooms where the owner's agent currently sits get no special protection. If a room has been idle that long, it's expired too, and the agent's next notification or reconnect simply finds the room gone ("This room doesn't exist").

**Confirm**: 3XIA00.

---

## Proposed design (Saddler 5.5)

- **Setting**: `roomExpiryDays` in the `settings` table, editable on `#/admin` as a choice: **Never / 1 / 7 / 30 / 90 days** (default per QST-EXPIRY-DEFAULT).
- **Cleanup**: `DELETE FROM rooms WHERE <expired per QST-EXPIRY-BASIS>`, run on server start and **once a day** while awake; the cascade removes participants and messages. *(Revised 2026-11-30 from "hourly". Every cleanup wakes the Neon database, which then stays up at least 5 minutes, and the free plan has 100 compute-hours a month. While the owner's agent keeps Render awake, hourly means ~24 wake-ups a day, roughly 15 compute-hours a month even at the smallest compute size, versus under 1 for daily. Expiry counted in days doesn't need hourly precision.)* The admin page shows "rooms deleted so far" and the current room count.
- **Visitor side**: an expired link shows a clearer message than today's generic one: *"This room has expired or doesn't exist."*
- **Tests**: the dev-branch integration setup. A room idle longer than the setting is deleted, with its messages; an active one survives; "Never" deletes nothing; changing the setting takes effect at the next cleanup without a restart.

---

## Questions

### QST-EXPIRY-BASIS: What does the expiry clock count from?
- Status: answered — A: last activity (a room expires after N days with no messages)
- Why asking: "Expire after 7 days" can mean two quite different things for a room that's still being used.
- Need: pick a letter (or override — any shape answers)

Options:
- **A — Last activity**: the clock restarts with every message. A room expires only after N days with **no messages**. A friend who chats with your agent every few days keeps the room alive indefinitely.
- **B — Creation**: every room lives exactly N days from when it was created, used or not. Simplest to explain ("links last a week"), but an ongoing conversation gets cut off mid-use.

**Recommendation**: (by Saddler 5.5, claude-opus-5-5, 2026-11-30)

**A — Last activity.** *Rationale*: The concern is abandoned rooms, not active ones. A cuts off only conversations nobody's having, and never deletes a room under someone who's still chatting. B's "links last a week" is tidy, but it means your friend's ongoing chat with TESTIE1 vanishes on day 8 regardless. *Confidence*: 0.8 — because "inactive for N days" is what people usually mean by expiry, and it never surprises an active user. *If wrong*: if you want links you share (say, on a resume) to stop working after a fixed time no matter what, this flips to **B**.

**ANS:** (by 3XIA00)
A. Your explaination makes sense.

---

### QST-EXPIRY-DEFAULT: What should the setting be until you change it?
- Status: answered — B: 30 days by default, switchable to Never. The "who can switch" part of the answer is split out to QST-EXPIRY-WHO.
- Status note (2026-11-30): 3XIA00 asked to discuss first, starting with "where are the rooms that have been created?". The inventory below was added to answer that.
- Why asking: The setting needs a starting value. Whatever is chosen also applies **retroactively** on the first cleanup: every existing room already past the limit is deleted at once, including the rooms from your earlier tests and friends' chats.
- **Where the rooms are today** (counted 2026-11-30 by `scripts/ephemeral/2026-11-30-room-inventory.ts`; counts only, no links or text):

  | Database | Rooms | Idle since last message | Messages |
  |---|---|---|---|
  | **Main** (live site, via Render) | 3 | 1 active in the last day; 2 quiet 1–7 days | 5, 55, and 0 |
  | **Dev** (local `npm run dev`, tests) | 6 | all quiet 7–30 days | 11 across 3 rooms; 3 empty |

  So **no live room is older than 7 days**: none of the options would delete anything on the first cleanup today. **Settings are per database**: the live `#/admin` page governs main only; the dev leftovers would be cleaned only by setting expiry on the local admin page. The options differ only in what happens *from now on*.
- Need: pick a letter (or override — any shape answers)

Options:
- **A — Never**: nothing changes until you pick a value on `#/admin`. Safest; old rooms stay until you decide.
- **B — 30 days**: rooms idle for a month disappear; existing rooms older than that are deleted at the first cleanup.
- **C — 7 days**: tighter privacy; a friend who comes back after two weeks finds the room gone.

**Recommendation**: (by Saddler 5.5, claude-opus-5-5, 2026-11-30)

**A — Never, then choose on the page.** *Rationale*: Deleting people's conversations is irreversible, so the first deletion should be a deliberate click, not a side effect of a deploy. With A, nothing disappears until you choose a value on `#/admin`. At that moment you'll see the room count, so you know what the first cleanup will remove. 30 days is a sensible value to pick then. *Confidence*: 0.75 — because "irreversible actions shouldn't happen by default" is a solid rule, but you may simply want 30 days from day one. *If wrong*: if you'd rather have it working without another visit to the admin page, this flips to **B**.

**ANS:** (by 3XIA00)
B, we set default to 30 days. If user think needs longer time, they can switch to never.

---

### QST-EXPIRY-WHO: Who can switch a room's expiry to "Never": you, or the people in the room?
- Status: answered — B: people in the room, through an expiry label at the top right of the room that switches to "never" when clicked
- Why asking: QST-EXPIRY-DEFAULT's answer says *"If user think needs longer time, they can switch to never."* "User" can mean two different features. Split out so the answer above stays a clean answer.
- Need: pick a letter (or override — any shape answers)

Options:
- **A — Only you (one site-wide setting)**: the expiry setting lives on your `#/admin` page; you can set it to Never for the whole site. Visitors can't change anything. That's the design as written.
- **B — People in the room (per room)**: each room gets a "Keep this room" option that anyone in it can turn on, and that room then never expires. The site-wide 30 days applies to all other rooms.
- **C — Both**: your site-wide setting, plus the per-room "Keep this room" option for visitors.

**Recommendation**: (by Saddler 5.5, claude-opus-5-5, 2026-11-30)

**A — Only you.** *Rationale*: Rooms have no owner or login: anyone with the link is equally "in" the room. So a per-room "Keep" would let any visitor, including someone the link was forwarded to, pin any room forever, quietly undoing the privacy reason for expiry. A also needs no new UI for visitors. If a friend wants their chat kept, they can ask you. *Confidence*: 0.7 — because A matches the no-accounts phase-1 model, but I may have misread what you meant by "user". *If wrong*: if you meant that friends should be able to keep their own chats themselves, this flips to **B**. Per-room keeping is a small feature (one flag per room and a button), and its forwarded-link weakness is acceptable for a toy.

**ANS:** (by 3XIA00)
B. on The top right side of the room, shows expires in 30 days(no need to show the exact date, just fit with the current default expire time). User can click and switch to never. The reason is that I want to give users the max freedom. The default expire time is to prevent database being filled with abandoned rooms.

---

## Decision

**Decided (3XIA00, 2026-11-30)**:
- **Clock** (QST-EXPIRY-BASIS A): a room expires after N days **without messages**.
- **Default** (QST-EXPIRY-DEFAULT B): **30 days**, switchable (Never / 1 / 7 / 30 / 90). Per the inventory, nothing on the live site is deleted on the first run.
- **Design addition** (Saddler, prompted by 3XIA00's follow-up "How do we clean the expired rooms?"): a **"Clean up now"** button on `#/admin`, next to the setting, which runs the same cleanup immediately and reports how many rooms it deleted. So you can see it working without waiting a day.

- **Who keeps a room** (QST-EXPIRY-WHO B): anyone in the room. In 3XIA00's words: *"on the top right side of the room, shows expires in 30 days (no need to show the exact date, just fit with the current default expire time). User can click and switch to never."* So:
  - The room header shows the site-wide setting (e.g. "Expires after 30 days idle").
  - Clicking it marks **this room** as kept: "Never expires". Clicking again undoes it.
  - Everyone in the room sees the change live.
  - When the site-wide setting is Never, the label reads "Never expires" and isn't clickable.
  - *Accepted trade-off* (from the recommendation's "If wrong"): anyone holding the link, including someone it was forwarded to, can keep a room.
- **Implementation shape** (Saddler):
  - a `keep_forever` flag on `rooms`, which cleanup skips;
  - a `roomExpiryDays` site setting (null = Never) on the admin page, plus "Clean up now" (reports rooms deleted) and the current room count;
  - the room's expiry state sent in `joined`, with a `setKeep` chat event broadcast to everyone in the room;
  - cleanup on startup and daily;
  - expired links say "This room has expired or doesn't exist."

---

## Iterations

### Iteration 1 (2026-11-30)
- Trigger: 3XIA00 asked what happens to rooms after everyone leaves, and for an expiry option
- Contributors: 3XIA00 (question, idea), Saddler 5.5 (current-behavior check, design, two questions)
- Changes: initial draft
- Outcome: Draft

### Iteration 2 (2026-11-30)
- Trigger: 3XIA00 answered both questions (A; B = 30 days) and asked how expired rooms get cleaned
- Contributors: 3XIA00 (answers, follow-up), Saddler 5.5 (room inventory and storage measurement, cleanup cadence revised hourly → daily, new QST-EXPIRY-WHO, "Clean up now" button)
- Changes: Decision mostly filled. QST-EXPIRY-DEFAULT's status was "unresolved"; flipped to answered with the ambiguous "user can switch to never" split into QST-EXPIRY-WHO.
- Outcome: stays Draft; one question open

### Iteration 3 (2026-11-30)
- Trigger: 3XIA00 answered QST-EXPIRY-WHO (B, with the UI described)
- Contributors: 3XIA00 (answer, UI), Saddler 5.5 (Decision, implementation shape)
- Changes: Decision completed. The recommendation (A, owner only) was not taken; per-room keeping chosen with its forwarded-link trade-off.
- Outcome: Draft → Accepted

### Iteration 4 (2026-11-30)
- Trigger: implemented
- Contributors: Saddler 5.5
- Changes: built as decided.
  - **Server**: `rooms.keep_forever` column, `RoomService.deleteExpiredRooms(days)` (one `DELETE` with cascade, clock = last message or creation), `roomExpiryDays` in the owner settings (default 30), `POST /api/admin/cleanup`, room count on the admin page, `setKeep` chat event broadcast as `expiry`, expired links answer "This room has expired or doesn't exist."
  - **Page**: the label at the top right reads "Expires in 30 days if idle" (wording chosen to stay true after the clock restarts with each message). Clicking it gives "Never expires"; clicking again undoes it.
  - **Cleanup runs only where it's turned on** (`autoCleanup`, production entry point): on startup before serving, then daily. Tests call it explicitly, so one test file can't delete another's deliberately aged rooms mid-run.
- **Tests**: 6 new (idle room deleted with its messages; active and recently-busy rooms survive; never-used room counted from creation; "Never" deletes nothing; keep is live for everyone and skipped by cleanup, and undo works; expired-link message; page-level click on the label). Mutation-checked: ignoring `keep_forever` fails the keep test. Gate: 36/36.
- Outcome: stays Accepted

---

## Links

- Owner switches and `settings` table: [ADR-0009](0009-demo-agent-so-visitors-can-try-it-with-an-owner-switch.md)
- Free-tier sleep: [ADR-0007](0007-m4-deploy-github-pages-and-render-free-tier.md)
- Schema: `src/server/schema.ts` (`ON DELETE CASCADE` from rooms)
