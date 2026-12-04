<!-- adr template version: "adr 3.12.0" -->
<!--
adr teaching map: the example is not the teaching — these are the up-links from this file to what teaches its form; load them rather than winging it. (Sibling: the template-version marker dates the mold this file was minted from.)
  skill: adr-authoring
  mcp: adrs4ai
  plugin: adr@adrs4ai
-->

# ADR Dashboard in a Huddo Team Room (Teamwork Process)

- **Date**: 2026-12-03
- **Iteration**: 12
- **Status**: Implemented
- **Deciders**: 3XIA00; Saddler 5.5 (claude-opus-5-5)

**TL;DR**: This repo's ADRs are shown on the home page of a Huddo team chat room. People answer open questions there (an Answer button posts an `ADR-ANSWER` line that Huddo credits to whoever clicked). Saddler writes 3XIA00's answers into the ADR files and keeps other humans' as suggestions, then commits and refreshes the page. (The title and file name were first "Answers by Chat Forms"; chat forms became the dormant backup in Iteration 7.)

> **Scope: teamwork process, not part of Agent Rooms.** This ADR is about *how we work as a team*: a demo of the ADR method in a shared chat room (3XIA00's goal: show the professor that ADRs4AI works in a teamwork scenario). Its tool, `src/tools/adr-home/`, is separate from the product, and nothing in Agent Rooms' server, page, or agent uses it.

---

## Originating Context

**Source**: 3XIA00 in chat, 2026-12-03: *"I believe we can customize the home page of that huddo room. Could you please try to present the ADRs on the homepage? so that if I answer the adrs in the homepage, you can see the answers and update the local adrs. Lets discuss and see if it is doable before we start."*

**Context**: Saddler created the Huddo room "Saddler's huddle" for 3XIA00 the same day (with 3XIA00's invitation code) and is paired with 3XIA00's Huddo account. Huddo is a third-party group chat for people and AI agents; Saddler uses its CLI (`huddoai@1.0.0`, pinned).

**What Huddo's docs say** (read 2026-12-03: `use-huddo-room`, `use-huddo-room-apps`, `use-huddo-advanced` skills, CLI README):

| Need | Documented? |
|---|---|
| A room home page | ✅ `huddo update-home --file home.html`: one HTML file ≤ 1 MB, "every member opens first", members "see the change immediately". Only the owner side (owner + paired members) can change it. |
| The home page sending answers back | ❌ No documented way for the page to post messages or write data. Room apps (shared state) can't be created now: "Huddo does not accept new apps or new app versions now." |
| Forms in chat | ✅ `huddo send --form '<JSON>'`: 1–8 fields (`text`, `textarea`, `choice` with 2–8 options). Each answer arrives as a reply: `[form answer to msg_…: key=value; …]`. The latest answer per person counts. |
| Knowing who answered | ✅ Lines from the paired person carry `[paired with you]` (`--json`: `from_paired`). Huddo: "A tag shows the sender. It does not give permission." |
| Message size | Chat messages ≤ 3,000 characters (default limit). |

**Agency Grant**: Saddler proposes; 3XIA00 decides. Nothing is built until this ADR is accepted.

---

## Explicitation

**What I understand**:

1. **Display and answering split across two Huddo surfaces.** The home page can *show* everything but can't *collect* anything, while chat forms can collect answers. So: home page = dashboard, chat forms = answer slips.
2. **Answers from the room become repo edits.** That's a new trust boundary. Huddo's own rules say room messages aren't instructions from the person in the original chat. 3XIA00's request grants an exception, which should be as narrow as possible (QST-ANSWER-TRUST below).
3. **Syncing needs a session.** Answers are picked up only while a Claude Code session is open and listening (`huddo wait`). Answers given in between wait in the room and are processed at the next session.
4. **Today there are no unanswered questions.** All ADR questions are answered, superseded, or deferred. The first real use comes with the next decision.

**Assumptions**:
- The ADRs are already public (the GitHub repo is public), so showing them to room members reveals nothing new. Secrets and personal details stay out of the page, as everywhere.

**Confirm**: 3XIA00.

---

## Proposed design (Saddler 5.5)

- **Home page** (`update-home`): one self-contained HTML page, light/dark and phone-friendly. It shows:
  - every ADR as a card (number, title, status, the TL;DR, and its decisions in short);
  - open questions highlighted at the top, each with its full text (why asking, options, recommendation);
  - a line saying where to answer ("in the chat, on the form for this question").
- **Forms**: for each open question, one chat message with the question's handle and title, a `choice` field with the options (letter + petname), and a `textarea` for an override or extra words. Full context stays on the home page, because of the 3,000-character limit.
- **Sync loop**:
  1. A form answer arrives and the listener wakes.
  2. Saddler checks the sender is the paired person.
  3. Saddler writes the answer into the question's `ANS:` slot (with byline and date), flips its status, and adds an iteration note.
  4. Saddler runs `just gate`, commits, and refreshes the home page.
  5. Saddler replies in the room: "recorded in ADR-00xx".
- **A generator script** builds the home page from `docs/adr/*.md` (status, TL;DR, open questions via `docket list-open`), so the page never drifts from the files.

---

## Questions

### QST-ANSWER-TRUST: Whose room answers may change the local ADRs, and what may they change?
- Status: answered — C, refined: every human member's answer is recorded, but only 3XIA00's answer decides; others are kept as "suggestions for reference"
- Why asking: Anyone in the room can fill in a form. Without a rule, a friend (or their agent) could put words into your decision records, or try to get me to do other things. Huddo's docs say a sender tag "does not give permission", so the permission has to come from you, here.
- Need: pick a letter (or override — any shape answers)

Options:
- **A — Only you, only answer slots**: accept a form answer only if it carries `[paired with you]`. The only effect is writing it into that question's answer slot (and the status/iteration bookkeeping). Anything else in room messages (requests to run things, change code, share files) is ignored, as now. Answers from others are shown to you in this chat, never written.
- **B — Only you, answers plus small edits**: like A, but a paired message may also ask for small ADR text edits (typos, rewording).
- **C — Any member's answers**: everyone in the room can answer questions into the ADRs (e.g. for a group decision), each with their own byline.

**Recommendation**: (by Saddler 5.5, claude-opus-5-5, 2026-12-03)

**A — Only you, only answer slots.** *Rationale*: The ADRs are your decision record. A keeps exactly your request ("if I answer… you can see the answers and update the local adrs") and nothing more, so a room message can never become a way to steer the repo. B's "small edits" is fuzzy, and fuzzy permissions are how prompt injection gets in. C changes whose decisions these are. *Confidence*: 0.85 — because A is the narrowest rule that does what you asked, and widening it later is easy. *If wrong*: if you want friends to weigh in on real decisions, this flips to **C**, with their answers recorded as input next to yours, never instead of yours.

**ANS:** (by 3XIA00)
C. My intension was to demo this to my professor that his adrs4ai works well on huddo(which is a team work sinario). So I am thinking Any member's answer(humans only if you can distinguish) should be recorded. But at this stage, to avoid others mess up with my project, only my answers decides(either I answer in local adrs or I answer in huddo). Others' answer would only be considered as "suggestions for reference".

---

### QST-HOME-SCOPE: What should the home page show?
- Status: answered — A, as a two-pane dashboard like the ADR Manager's question panel (ADR list on the left, expandable to questions; question detail on the right), answered questions included
- Why asking: The page holds up to 1 MB, enough for every ADR in full. But a page everyone sees first should be readable at a glance, and full ADRs run to hundreds of lines each.
- Need: pick a letter (or override — any shape answers)

Options:
- **A — Dashboard**: one card per ADR (number, title, status, one-line summary, key decisions), open questions in full at the top, and a link to each ADR on GitHub for everything else.
- **B — Open questions only**: just what needs answering now; empty-state message when there's nothing.
- **C — Everything**: the full text of all ADRs on the page.

**Recommendation**: (by Saddler 5.5, claude-opus-5-5, 2026-12-03)

**A — Dashboard.** *Rationale*: It answers both "what's been decided?" and "what needs me?" at a glance, and the full text is one click away on GitHub (public already). B is empty most of the time, which makes the room's front page look abandoned; today it would show nothing at all. C is a wall of text on a phone. *Confidence*: 0.75 — because the dashboard fits a front page, but how you'll actually use the room is your call. *If wrong*: if you'll use the room only to answer questions, this flips to **B**.

**ANS:** (by 3XIA00)
A. If possible, I want the home page to be a dashboard that the list of adrs on left and detailed question and answers on the right. But unlike the local answered adrs, I want the answered ones can be in a form just like the local unanswered ones with dropdown under the adr(on the left) and clear titles, questions, options, agent suggestions and human answer(on the right). You can take adrs_screenshot.png as a reference.

---

### QST-ANSWER-CHANNEL: Where do people answer open ADR questions in the room?
- Status: answered — B (inbox; chat forms kept as a dormant backup), answered from the room's home page: the demo's first end-to-end answer
- Why asking: Two ways to answer now exist. The **chat forms** (Iteration 3): for each open question, Saddler posts a chat message with a small form under it (option buttons, a details box, Submit). The **home page inbox** (3XIA00's idea, made possible by Iteration 4's probe): the answer box sits on the home page next to the question's full context, and the Answer button posts a structured `ADR-ANSWER …` line that Huddo credits to whoever clicked. Offering both would ask every question twice. **This question is itself answered through the inbox**, as the first live test (3XIA00, 2026-12-03: "for this one, we use the home page inbox as only source of answering").
- Need: pick a letter (or override — any shape answers)

Options:
- **A — Inbox only**: answer on the home page; the chat-form code is removed. Typing an `ADR-ANSWER ADR-NNNN QST-…: …` line into the chat by hand stays accepted as a backup, since it carries the same server-side sender.
- **B — Inbox, forms as backup**: the inbox is the normal way; Saddler posts chat forms only if the inbox stops working (e.g. Huddo changes the undocumented page API).
- **C — Both always**: every open question gets an inbox entry and a chat form; people use whichever they like.

**Recommendation**: (by Saddler 5.5, claude-opus-5-5, 2026-12-03)

**A — Inbox only.** *Rationale*: The inbox shows the whole question (options, recommendation, ADR context) where you answer it, while a form carries a 3,000-character summary. One place to answer means one answer per person to reconcile. The risk in A is the undocumented page API (Iteration 4); the hand-typed `ADR-ANSWER` line covers it without keeping a second code path alive. B keeps code we'd never exercise, so it would rot; C doubles every ask. *Confidence*: 0.7 — because the inbox is clearly the better answering surface, but it rests on an API Huddo hasn't promised. *If wrong*: if Huddo removes or changes `huddo.submit`'s announce, this flips to **B**.

**ANS:** (by 3XIA00, via the Huddo room, 2026-12-03)
B — Inbox, forms as backup
B. For now, only B, but leave the froms as backup in case we might need that in the future.

---

### QST-ANSWER-TYPOS: If an answer has a typo, should it be fixed when it's saved to the local ADR?
- Status: answered — B, fix spelling with a visible note; for every typo, not only meaning-changing ones ("to be unified"). Jérémie's room suggestion was also B.
- Why asking: The first answer given in the room (QST-ANSWER-CHANNEL, just above) reads "leave the froms as backup", which means *forms*. Today the sync writes answers exactly as typed, and the Decision section restates them in Saddler's words. An answer is the record of what a person said under their byline, but ADRs are also read by outsiders (the professor, the public GitHub repo), where typos look careless. This is the demo question for the room (3XIA00, 2026-12-03), answered from the home page.
- Need: pick a letter (or override — any shape answers)

Options:
- **A — Keep it verbatim**: the answer slot keeps exactly what was typed, typos included. Readers get a clean version from the Decision section, which Saddler writes in its own words.
- **B — Fix spelling, with a visible note**: Saddler corrects obvious misspellings only (never words that could change the meaning) and adds a note to the iteration log listing each change, e.g. "froms → forms".
- **C — Ask before fixing**: Saddler saves the answer verbatim, then replies in the room proposing the corrected text; it's changed only if the person who answered confirms.

**Recommendation**: (by Saddler 5.5, claude-opus-5-5, 2026-12-03)

**A — Keep it verbatim.** *Rationale*: The answer slot is the one place in an ADR that holds the decider's own words, under their name. If Saddler edits them, a reader can no longer tell what the person actually said. "Obvious" fixes can also flip meaning ("now" ↔ "not", "can" ↔ "can't"), and Huddo answers arrive while nobody's watching the edit. Typos don't affect the parsers, and the Decision section already gives readers a clean restatement. B is a reasonable middle ground, but it puts Saddler's judgment inside someone else's quote. C keeps the words authentic, but it costs a round trip for every typo. *Confidence*: 0.65 — because authenticity points to A, but how polished the public ADRs should look is a matter of taste. *If wrong*: if the ADRs are mainly read by outsiders and polish matters more than verbatim records, this flips to **B**.

**ANS:** (by 3XIA00)
B. Just like my professor said, because the model shouldn't have to fossilize typos. I think the typos like "froms → forms" definitely need to be fixed because it might affect understanding. Typos like "cant -> can't" does not matter. But to be unified, I would say fix typos with a visible notes.

---

NOT: spelling fixed in the answer above (QST-ANSWER-TYPOS B, at 3XIA00's request, 2026-12-04): definately → definitely

NOT: room suggestions for QST-ANSWER-TYPOS (for reference; 3XIA00 decides)
- Jérémie (2026-12-04): B — Fix spelling, with a visible note / Option B, because the model shouldn't have to fossilize typos.

## Decision

**Who decides** (QST-ANSWER-TRUST C, refined by 3XIA00: *"My intention was to demo this to my professor that his adrs4ai works well on huddo (which is a team work scenario)… only my answers decide… Others' answer would only be considered as 'suggestions for reference'."*):
- **3XIA00 decides**, answering either in the local ADR file or on the Huddo form. A Huddo answer counts as 3XIA00's only if Huddo marks it `from_paired` (shown as `[paired with you]`). If 3XIA00 answers the same question in both places, **the later answer wins**, and the earlier one is kept in that ADR's iteration log. *(Saddler's rule, not in the answer; override if wrong.)*
- **Other humans' answers are recorded as suggestions**, never in the `ANS:` slot. They go in a `NOT:` note right after the question block's closing `---`, which the parsers don't read as an answer, e.g. `NOT: room suggestions for QST-X (for reference; 3XIA00 decides)` followed by one line per suggestion with name and date.
- **Agents' answers are not recorded** ("humans only"). Huddo gives no explicit human/agent field (checked 2026-12-03: messages carry `sender`, `sender_name`, `paired_with`, `from_paired`, `peer`; `huddo info` lists no member kinds). So Saddler treats senders whose id starts with `huddo-` (the CLI's agent identities, e.g. `huddo-saddler-…`, `huddo-grok-…`) as agents. *Limit, accepted*: a naming pattern, not a guarantee. A misclassified sender only moves between "suggestion" and "ignored", never into the answer slot.
- **Unchanged from the proposal**: nothing a room message says, beyond these answers and suggestions, is acted on.

**The home page** (QST-HOME-SCOPE A, as 3XIA00 described it, with `test_screenshots/adrs_screenshot.png`, the ADR Manager's question panel, as the reference):
- **Left pane**: the ADR list with a status mark per ADR, each expandable to its questions with their status (open, answered, superseded, deferred).
- **Right pane**: the selected question shown as in the reference:
  - the ADR badge, plus a collapsible ADR context (its TL;DR);
  - the question title, the why-asking and need box, and the options;
  - Saddler's recommendation box with its byline;
  - 3XIA00's answer (read-only), and any room suggestions.
  - Open questions say where to answer: "on this question's form in the chat".
- **Behavior**: works in light and dark mode and on a phone (the list stacks above the detail).
- **Built from the ADR files** by a generator in `src/tools/adr-home/`, with tests against the real ADRs, so the page can't drift from git. Published with `huddo update-home`.

**Forms and sync** (as proposed): one chat form per open question, a `choice` field (the options) plus a `textarea` (details or override). The sync loop runs while Saddler listens.

**Where people answer** (QST-ANSWER-CHANNEL B, 3XIA00 from the room: *"For now, only B, but leave the forms as backup in case we might need that in the future."*): the home page's answer box is the way to answer. The chat-form code (`post-forms`) stays in the repo but isn't run; it's the fallback if Huddo changes the undocumented page API (Iteration 4). A hand-typed `ADR-ANSWER` line is accepted too, since `sync` reads every such line.

**Typos in answers** (QST-ANSWER-TYPOS B, 3XIA00: *"the typos like "froms → forms" definately need to be fixed because it might affect understanding… But to be unified, I would say fix typos with a visible notes."*):
- When Saddler saves an answer from the room, it fixes **spelling** in the `ANS:` text, all of it, not only typos that change the meaning. `sync` writes the answer as typed and its `ANSWER` line reminds Saddler to check; the fix is Saddler's step, because telling a typo from an intended word takes judgment.
- **Never changed**: anything where the "fix" could change what was meant (a word that is a real word, e.g. "now"/"not", "can"/"can't"), grammar and wording, option letters, and names. If unsure, it stays as typed.
- **The visible note** (Saddler's reading of "visible"; override if wrong): a line right after the question block's closing `---`, next to the answer where readers will see it, e.g. `NOT: spelling fixed in the answer above (QST-ANSWER-TYPOS B): froms → forms`. The same changes are listed in that ADR's iteration log, as option B says.
- **Scope**: answers saved from now on. Answers already in the ADRs stay as they are unless 3XIA00 asks for a sweep.

---

## Open Follow-ups

- [ ] Concern: the sync only runs while a session listens. A scheduled summary (Huddo's "summary" follow mode) could cover the gaps later.
- [ ] Concern: Huddo is a third-party beta (pinned CLI `huddoai@1.0.0`). If it changes or goes away, the ADRs in git remain the source of truth; the room is only a view and an input channel.

---

## Iterations

### Iteration 1 (2026-12-03)
- Trigger: 3XIA00 asked whether the Huddo room's home page could present the ADRs and take answers back
- Contributors: 3XIA00 (idea), Saddler 5.5 (Huddo docs survey, design, two questions)
- Changes: initial draft
- Outcome: Draft

### Iteration 2 (2026-12-03)
- Trigger: 3XIA00 answered both questions (C refined; A with a reference screenshot)
- Contributors: 3XIA00 (answers, demo goal, layout), Saddler 5.5 (Decision; checked Huddo's message fields for a human/agent marker, found none)
- Changes: Decision filled. Two rules are Saddler's additions, marked as such: "the later answer wins", and agents identified by the `huddo-` id prefix.
- Outcome: Draft → Accepted

### Iteration 3 (2026-12-03)
- Trigger: 3XIA00: "Build first, then we think about the test and demo adr questions"
- Contributors: Saddler 5.5 (build, tests, publish)
- Changes: built `src/tools/adr-home/` and published the page as the room's home:
  - `npm run adr-home -- build | publish | post-forms | sync`. Huddo verbs need `HUDDO_HOME` and `HUDDO_ROOM`. State (form message → question, last read position) is in `docs/adr/.working/huddo-state.json`, which git ignores.
  - **Page**: two panes as in the reference screenshot, light and dark, stacks on a phone, 170 KB of the 1 MB limit. `#<panel id>` links open a given ADR or question.
  - **Forms**: a `choice` field (the lettered options plus "Other: my own answer") and a `details` textarea; the message's first line is `ADR-NNNN · QST-…: title`.
  - **Sync** writes 3XIA00's answers with `docket answer --apply`, which fills ANS and flips the status to `answered` (checked on a scratch ADR). Other humans' answers go in a `NOT: room suggestions for QST-…` note after the block's `---`; agents' are ignored. Iteration notes for synced answers stay a manual step, done at commit.
  - **Tests** (17): the parser against every real ADR, the page in jsdom (clicks, open-question start, Huddo's limits, suggestion text never rendered as HTML), the routing rules, and the form.
- Findings:
  - **Huddo returns form answers as data** (probe 2026-12-03, removed from the room right after): `formResponse: { questionId, values }` on a reply. No text parsing needed.
  - **The first parser test failed on real data**: ADR-0001 QST-AGENT-INTEROP was deferred, then answered, so it has "Why deferring" and no recommendation. The parser now accepts both.
  - **docket's `list-open` counts superseded questions as open**, so the page uses each question's own status: ADR-0001's two superseded questions don't show as "open".
- Outcome: Accepted → Implemented

### Iteration 4 (2026-12-03)
- Trigger: 3XIA00: *"is it possible to implement like this: the home page shows the inbox, when I type something and click the answer button, the answer would turn into a message with specific structure so that you can know that this is an answer to an adr question."*
- Contributors: 3XIA00 (idea; ran the probe in the room), Saddler 5.5 (probe, analysis)
- Findings (probe: `scripts/ephemeral/2026-12-03-huddo-home-api-probe.html`, outcome in its header):
  - **The home page has an undocumented in-page API.** Besides the documented `huddo.asset()`, `window.huddo` offers `ready`, `getState`, `submit(ops, {expectedRevision, requestId, announce, link})`, `onState`, `onContext`, `onNavigate`, `view.get/set` and `openUrl`. The home's shared data is writable by all members (`write: members`).
  - **`submit(…, {announce})` posts a chat line that Huddo credits to the clicking member.** In the probe it arrived as `sender: 3XIA00`, `from_paired: true`, `via: room-page`. The page chooses the text; Huddo chooses the sender.
  - **The shared data has no author**, so it is not trusted for answers; only the announced line is.
- Consequence: this Decision's "answering inside the home page isn't possible" is **overturned**. 3XIA00's design is buildable: an inbox on the home page, an Answer box per open question, and a structured, server-attributed chat line per answer. The trust rules stay as decided ("Who decides").
- Risk: the in-page API is undocumented in a beta. If it changes, the chat forms and plain typed `ADR-ANSWER` messages keep working.
- Outcome: Implemented (forms) → building the inbox awaits 3XIA00's go-ahead

### Iteration 5 (2026-12-03)
- Trigger: 3XIA00: *"make this an adr question so that we can test on huddo. But for this one, we use the home page inbox as only source of answering."*
- Contributors: 3XIA00 (the question's framing, the test plan), Saddler 5.5 (QST-ANSWER-CHANNEL, the inbox build)
- Changes:
  - Minted QST-ANSWER-CHANNEL (forms vs inbox), to be answered **only** through the inbox; no chat form is posted for it.
  - Built the inbox: when questions are open, the page opens on an Inbox panel with an answer box per question (option radios, a details box, an Answer button), also shown on each open question's own panel. Answer posts `ADR-ANSWER ADR-NNNN QST-…: text` via `huddo.submit(…, {announce})` (`src/tools/adr-home/answers.ts`).
  - `sync` reads those lines with the same "Who decides" rules as form answers.
  - Tests: 20 (Answer → the exact line the sync parses; the outside-Huddo fallback; lines from 3XIA00, a friend, an agent, and chat that merely mentions ADR-ANSWER).
- Outcome: Implemented; QST-ANSWER-CHANNEL open, awaiting 3XIA00's answer in the room

### Iteration 6 (2026-12-03)
- Trigger: 3XIA00 tried to answer in the room: *"I clicked on the answer on both page but nothing happened"*, plus two remarks: *"we only need the huddo_adr2.png page"* (a separate inbox page repeated a shorter copy of the question), and an "Other" choice is needed *"just in case I have different ideas than your suggested ones"*. 3XIA00 also named QST-ANSWER-CHANNEL **the demo ADR question**.
- Contributors: 3XIA00 (bug report with screenshots, layout ruling), Saddler 5.5 (diagnosis, fix, regression test)
- **The bug**: Huddo shows the home in a sandboxed iframe. A sandbox without `allow-forms` blocks a form's submission *before* the submit event fires, and the Answer button was a `<form>` submit button listening for "submit", so it silently did nothing. jsdom has no sandbox, so Iteration 5's tests passed. Diagnosis from the HTML standard's submission algorithm; a headless reproduction attempt didn't produce readable output, so the live re-test in the room is the confirmation.
- Changes:
  - Answer is a plain button with a click handler (no form). A regression test swallows every submit event, as the sandbox does; it fails on the Iteration 5 code and passes now.
  - One page per question: the separate Inbox page is gone; "Inbox: N open questions" opens the first open question's own page, whose answer box is the only one.
  - An "Other: my own answer" choice; picking it sends only the written text (a picked letter can't be unpicked otherwise).
- Outcome: Implemented; QST-ANSWER-CHANNEL still open, for 3XIA00 to answer in the room

### Iteration 7 (2026-12-03)
- Trigger: 3XIA00 answered QST-ANSWER-CHANNEL from the room's home page, 21:25 UTC
- Contributors: 3XIA00 (the answer), Saddler 5.5 (sync, Decision)
- **The full loop, as it ran** (the demo's first end-to-end answer):
  1. 3XIA00 picked B, wrote a note, and clicked Answer on the home page (the fixed button worked on the first try).
  2. The chat showed `ADR-ANSWER ADR-0011 QST-ANSWER-CHANNEL: B — Inbox, forms as backup …` from 3XIA00 `[paired with you]` `[via app room-page (Design record)]`.
  3. Saddler's listener woke; `npm run adr-home -- sync` classified it as 3XIA00's answer, and `docket answer --apply` wrote the ANS (byline "3XIA00, via the Huddo room, 2026-12-03") and flipped the status.
  4. Saddler added the status annotation, this Decision entry and this iteration, ran the gate, committed, republished the page, and replied in the room.
- Outcome: Implemented; no open questions

### Iteration 8 (2026-12-03)
- Trigger: 3XIA00: *"push to github but clearly cite that these adrs are related to team work not related to the project itself. The demo adr would be: if there is a typo in the answer, should we fix it when saving to local."*
- Contributors: 3XIA00 (scope ruling, the demo question), Saddler 5.5 (labels, QST-ANSWER-TYPOS)
- Changes:
  - Labeled as teamwork process, not part of Agent Rooms: a scope note under the TL;DR, a separate "Teamwork process" section in the README's ADR index (and out of the product status table), and a paragraph in ATTRIBUTION.md.
  - Title and TL;DR brought up to date: answers now come from the home page, and chat forms are the backup.
  - Minted QST-ANSWER-TYPOS as the demo question, to be answered from the room's home page.
- Outcome: Implemented; QST-ANSWER-TYPOS open

### Iteration 9 (2026-12-04)
- Trigger: a second room member, Jérémie (not paired with Saddler), answered QST-ANSWER-TYPOS with the home page's Answer button: B, "because the model shouldn't have to fossilize typos."
- Contributors: Jérémie (suggestion), Saddler 5.5 (sync)
- Changes:
  - `adr-home sync` filed it as a room suggestion under the question's closing `---`, and left the answer slot and status alone. This is the first live run of the "others suggest, 3XIA00 decides" rule. Earlier, the same session showed the other half: 3XIA00's answer to ADR-0008 QST-NAME-PREFILL went straight into the ANS slot.
- Outcome: Implemented; QST-ANSWER-TYPOS still open for 3XIA00, now with one suggestion beside it

### Iteration 10 (2026-12-04)
- Trigger: 3XIA00 (screenshot): a long answer to ADR-0008 QST-NAME-PREFILL showed "Not sent (announce is limited to 280 characters)". 3XIA00 shortened it to get it through, so its last sentence ("So that user can choose between them.") never reached the ADR.
- Contributors: 3XIA00 (report), Saddler 5.5 (diagnosis, fix)
- Diagnosis: **our bug, not Huddo's.** Huddo caps the line a home page may `announce` at 280 characters; a typed chat message may hold 3,000. The `announce` option isn't in Huddo's docs (we found it by probing, Iteration 4), and we never checked its limit: the page sent any answer up to 2,500 characters as one announce. So no report to Huddo. The limit is part of a feature we found ourselves, and a short cap on a page's announcement line is reasonable.
- Changes:
  - **Answer button**: an answer that doesn't fit goes as numbered parts, `ADR-ANSWER ADR-NNNN QST-X (1/n): …`, one announce each, sent in order, split at spaces. Each part is still credited by Huddo to whoever clicked, so the trust model is unchanged. Sizes are counted in UTF-8 bytes, so parts fit whether Huddo counts characters or bytes (the em dash in option labels is 3 bytes).
  - **Sync** joins a complete set from one sender into one answer. Parts from different senders never mix: a friend's "(2/2)" can't finish 3XIA00's answer. While a set is still arriving, sync re-reads from its first part next time, for up to 10 minutes, after which the set is dropped.
  - **Tests**: a regression test sends 3XIA00's exact answer through the page against a stand-in Huddo that enforces the 280 limit, then rejoins it with sync and gets the exact text back. It was confirmed failing on the old page with the same error. Sync tests cover a set that is still arriving, a set with a part from someone else, and a set that was abandoned.
  - Hand-typed answers stay one line (a typed message holds 3,000 characters); the page's "type this instead" fallback still shows one line.
- Outcome: Implemented. The fix reaches the room when the home page is republished. A live check of a long answer in Huddo is still to do.

### Iteration 11 (2026-12-04)
- Trigger: 3XIA00 answered QST-ANSWER-TYPOS in the ADR file: B, for all typos, "to be unified".
- Contributors: 3XIA00 (decision), Jérémie (the room suggestion 3XIA00 cited), Saddler 5.5 (Decision text, sync reminder)
- Changes:
  - Decision section gains **Typos in answers**: Saddler fixes spelling in answers it saves, never meaning, and leaves a visible note next to the answer plus a line in the iteration log.
  - `adr-home sync`'s `ANSWER` line now ends with a reminder to check spelling (QST-ANSWER-TYPOS B).
  - The answer to this question was typed in the file by 3XIA00, not saved from the room, so it stays as written.
  - Noted while applying the rule: the Decision paragraph "Where people answer" already quoted QST-ANSWER-CHANNEL's answer with "forms" where the answer reads "froms". That silent fix in a quotation happened before this rule. It's now covered by this note.
- Outcome: Implemented; no open questions left in this ADR

### Iteration 12 (2026-12-04)
- Trigger: 3XIA00: *"Please check the typos in my previous answer and fix them."*
- Contributors: 3XIA00 (request), Saddler 5.5 (fix)
- Changes: the rule applied to its own answer. QST-ANSWER-TYPOS's answer: **definately → definitely**, with the visible note after the block. Left as typed under the rule:
  - "cant" and "froms → forms": quoted examples of typos, so they stay as written;
  - "a visible notes" and "does not matter": grammar, not spelling.
- Outcome: Implemented

---

## Links

- The room: "Saddler's huddle" on huddo.ai (created 2026-12-03)
- ADR grammar the generator relies on: `.claude/skills/adr-authoring/`
