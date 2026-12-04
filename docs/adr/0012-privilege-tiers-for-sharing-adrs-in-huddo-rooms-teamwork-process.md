<!-- adr template version: "adr 3.12.0" -->
<!--
adr teaching map: the example is not the teaching — these are the up-links from this file to what teaches its form; load them rather than winging it. (Sibling: the template-version marker dates the mold this file was minted from.)
  skill: adr-authoring
  mcp: adrs4ai
  plugin: adr@adrs4ai
-->

# Privilege Tiers for Sharing ADRs in Huddo Rooms (Teamwork Process)

- **Date**: 2026-12-04
- **Iteration**: 4
- **Status**: Accepted
- **Deciders**: 3XIA00; Saddler 5.5 (claude-opus-5-5) proposes; the professor's feedback is the origin

**TL;DR**: Not every ADR should be visible to everyone in a Huddo room. Give each ADR a tier (public, team, secret): public ones on the room's home page, team and secret ones sent only to allowed people (by Huddo whisper, end-to-end encrypted, or a separate room), with secret ADRs stored behind a login whose token Saddler keeps in `.env`.

> **Scope: teamwork process, not part of Agent Rooms**, like [ADR-0011](0011-adr-dashboard-in-the-huddo-room-answers-by-chat-forms.md), which this extends. 3XIA00 wants this tooling for future projects too, so the design must work when a project's repo is private, even though this repo is public.

---

## Originating Context

**Source**: 3XIA00 in chat, 2026-12-04, relaying the professor's feedback on ADR-0011:

> *"not anybody should see adrs. Because he thinks the ideas are the most valueable properties. Putting adrs in a public room/repo means people can just steal the ideas and make a perfect copy of our product. He suggests that there should be a privilage tower that some adrs like open questions or unnecessary ones can be public, while some should be private requires auth like login etc. Some topic secret ones should require sudo mode."*

Then, after discussing it:

> *"This project so far is still a small personal project. I dont think people would just come and steal mr. nobody's idea. So dont worry. We can keep the repo public. If one day I decide to publish to everyone and want to make money or start a company, or realize the repo is getting attentions, then we think about whether our adrs and codes needs privacy. But sharing adrs on huddo does need a privilege tower because I want to use this team work adr on other future projects as well. For sudo, I think we can request a auth token+login so that you can store the token in enviornment to avoid being blocked."*

**Decided in that conversation**, recorded here:
- **This repo stays public**, ADRs included. Revisit if 3XIA00 commercializes, publishes widely, or the repo draws attention.
- **Not done**: gitignoring the ADRs. It wouldn't hide them (tracked files stay tracked, and the history stays public), and committing ADRs is how this method works.

**Agency Grant**: Saddler proposes; 3XIA00 decides. Nothing is built until the questions below are answered.

---

## Explicitation

**What I understand**:

1. **What Huddo can and can't enforce** (checked 2026-12-04 in the CLI `huddoai@1.0.0` and ADR-0011's probes):
   - A room's home page is **one page, the same for every member**. Room roles are only `owner` and `member`. There's no per-member page and no per-member visibility.
   - The page arrives **whole** in each member's browser. Hiding parts of it with the page's script is not protection: anyone can read the page source.
   - The page **can't load anything from outside Huddo** (ADR-0011 tests: "nothing loaded from other sites"), so it can't ask a server for a login.
   - So the home page's only access control is **who is a member of which room** (rooms are joined by invitation).
   - **But Huddo has whispers** (3XIA00's pointer; checked in the CLI the same day): `huddo whisper <text> --to WHO [--file PATH]` sends a message, and files, that **only WHO can read**. Everyone else in the room sees just "[whisper to WHO]". The CLI encrypts it end to end, for the recipient's devices (`sealWhisper` in `huddo.mjs`), so even Huddo's server can't read it. One recipient per whisper. Whispers to Saddler come back readable in `huddo read`, so answers can travel the same way.
2. **The professor's "sudo" is a second, stronger check** for the most sensitive ADRs. 3XIA00's version: a login plus an auth token, with the token stored in `.env` so Saddler can work without being stopped by an interactive login. `.env` already holds this project's secrets and is never committed.
3. **Answers must respect tiers too**: a question may only be answered from a room that can see it. Otherwise someone in the public room could type an `ADR-ANSWER` line for a team-tier question they've never seen. *(Saddler's rule, not yet in an answer; override if wrong.)*

**Assumptions**:
- **This repo's tiers are a rehearsal.** While the repo is public, anything on GitHub is readable by anyone, so tiers in Huddo protect nothing real here. They matter for future projects with private repos.
- **Tier names.** "Team" is the professor's "private, requires login"; "secret" is his "sudo".

**Confirm**: 3XIA00.

---

## Questions

### QST-TIER-NAMES: What are the three tiers called?
- Status: answered — D, public / internal / confidential
- Why asking: Three sets of names are now in play. This draft says public / team / secret. 3XIA00's answers below say public / private / sudo ("the private and sudo ones", "agent room design be private", "ADR 0012 be sudo"). And 3XIA00's answer to QST-TIER-LABEL proposes public / protected / private, like Java's access modifiers. The same word "private" means the **middle** tier in one set and the **top** tier in another, so the names must be settled before the answers are turned into a Decision. 3XIA00: *"We should decide the naming first to avoid misunderstanding."*
- Need: pick a letter (or override — any shape answers)

Options:
- **A — public / protected / private** (Java-style, 3XIA00's proposal): **public** = anyone in the room; **protected** = people who log in; **private** = log in plus a token ("sudo"). The answers below would read: "private" → **protected**, "sudo" → **private**.
- **B — public / private / sudo** (the words used in the answers below): **private** = log in; **sudo** = log in plus a token. No translation needed.
- **C — public / team / secret** (this draft's words): names that say who may read rather than how access is checked.
- **D — public / internal / confidential** (the common data-classification ladder): **public** = anyone in the room; **internal** = members who sign in; **confidential** = sign in plus a key. The answers below would read: "private" → **internal**, "sudo" → **confidential**. How access is checked ("sign in", "sign in + key", or GitHub's own term "sudo mode") stays a separate word for the mechanism, not the tier's name.

**Recommendation**: (by Saddler 5.5, claude-opus-5-5, 2026-12-04)

**A — public / protected / private.** *Rationale*: the Java analogy holds where it matters. Java's modifiers narrow access in the same order (public → protected → private), so a programmer reads the ladder correctly at a glance. Java's default, with no modifier, is not public either, which matches "an unlabeled ADR is not public" (QST-TIER-LABEL A). And **private** ADRs would live in a **private** repo (QST-SUDO B), so the word means the same thing in both places. Where the analogy is loose, which the answer asked to be told: Java's modifiers say which *code* may use a member and are checked by the compiler; ours say which *people* may read an ADR and are enforced by login and encryption. Java's `protected` is about subclasses and packages; ours is just "logged-in members". The ordering is right, the mechanism is not the same. B keeps "private" for the middle tier, which clashes with the private repo holding the top tier. C is clear but is nobody's words. *Confidence*: 0.75 — because A's ordering is right and lines up with the repo split, but readers who don't know Java may hear "private" as "anything not public". *If wrong*: if the people using these rooms aren't programmers, this flips to **C**.

**Recommendation, revised**: (by Saddler 5.5, claude-opus-5-5, 2026-12-04)

**D — public / internal / confidential.** *Walking back A*, because its own falsifier fired: 3XIA00 widened the audience to "everyone and every agent". The names may become a Huddo feature (an ADR slot next to media and files), so the users won't all be programmers. *Rationale*:
- **Everyone already knows this ladder.** It's the standard way companies label documents (public → internal → confidential), so non-programmers read the order correctly, and so do agents: the words have one settled meaning in what models were trained on. GitHub's repo visibility uses the same first two steps (public, internal, private).
- **No word means two things.** "Private" is avoided entirely. In A it's the top tier, in B the middle, in everyday speech "anything not public", on GitHub a repo you must be invited to, and in chat apps a 1:1 conversation. Every one of those readings would be in some reader's head.
- **The name says who may read; the mechanism stays separate.** "Sign in" and "sign in + key" (or "sudo mode", which GitHub uses for re-checking who you are before sensitive actions) describe how access is checked, and that can change without renaming tiers.
- **It fits a label field exactly**: `Visibility: public | internal | confidential`, three lowercase words, no two alike.

C says much the same, but "team" is vague about who is on it, and "secret" sounds like a spy novel. A is good for programmers only. B keeps "private" in the middle. *Confidence*: 0.8 — because it's the established vocabulary for exactly this job, and it avoids the one ambiguous word. *If wrong*: if Huddo's own interface already uses one of these words for something else (e.g. "internal" for staff-only rooms), this flips to **C**.

**ANS:** (by 3XIA00)
D. this is more mature and clearly understandable to everyone and every agent.

---

### QST-TIER-ROOMS: How should the tiers map onto Huddo rooms?
- Status: answered — D, refined: one home page listing all ADRs, locked ones unlocked by sign-in (+ token); locked answers go as whispers
- Why asking: A Huddo room shows one home page to all its members, and the page can't check who's looking (Explicitation 1). So "who sees which tier" has to come from room membership or from encryption inside the page. This choice decides how many rooms a project needs and what people must do to see team-tier ADRs.
- Need: pick a letter (or override — any shape answers)

Options:
- **A — One room per tier**: a public room shows public ADRs; a team room (invite only the people you trust) shows public + team ADRs; secret ADRs are never published to Huddo. Joining the team room *is* the login. Answers are accepted only for questions that room shows.
- **B — One room, public only**: the room shows only public ADRs. Team and secret ADRs are read where they live (the repo, with its own access control). Simplest, but the team can't answer team-tier questions in Huddo.
- **C — One room, locked sections**: the page carries team-tier ADRs encrypted, and a password typed in the page unlocks them in the browser. One room, but the password has to be shared in some other way, can't be taken back from one person without changing it for all, and is only as strong as people's care with it.
- **D — One room, private tiers by whisper** (3XIA00's idea): the home page shows only public ADRs. Team and secret ADRs reach people by whisper: a member asks in the room (e.g. `ADR-REQUEST ADR-0005`), Saddler checks that person against the tier's list of allowed people (kept locally, not in the public repo), and whispers them the ADR as a file plus its open questions. They answer by whispering an `ADR-ANSWER` line back to Saddler. Per-person access, encrypted end to end, one room. But team-tier ADRs arrive as files in the chat, not in the page's two-pane view, and requests are served only while Saddler is listening.

**Recommendation**: (by Saddler 5.5, claude-opus-5-5, 2026-12-04)

**D — One room, private tiers by whisper.** *Rationale*: whispers give what the page can't: per-person access (allow or remove one person at a time, which C can't), end-to-end encryption so even Huddo's server can't read team and secret ADRs (A's team room is readable by Huddo's server), and no second room to manage. It also covers the secret tier, and does it better than a room on a third-party service would. What it gives up is the dashboard view for private ADRs: they come as files. And in this draft, before 3XIA00 pointed at whispers, I recommended **A**; I'm walking that back for these reasons. *Confidence*: 0.65 — because whisper's guarantees come from reading the CLI's code, not from Huddo's docs or a test yet, and reading ADRs as chat files may feel worse than a page. *If wrong*: if the first live whisper doesn't behave as the code says, or reading private ADRs as files is too clumsy, this flips to **A**.

**ANS:** (by 3XIA00)
D. If possible, I still want the adrs showing on home page, the private and sudo ones would not be visible by default. If user want to see, they need to login or login + token. They can still answer the visible ones on homepage. When they click answer in homepage, the public ones will be answered as a public message. private and sudo ones will be answered as a whisper.

---

### QST-TIER-LABEL: Where is an ADR's tier written down?
- Status: answered — A; the answer also proposes tier names, asked separately as QST-TIER-NAMES
- Why asking: The page builder needs to know each ADR's tier. The professor suggested open questions could be public; that's a per-question tier, which is finer than per-ADR.
- Need: pick a letter (or override — any shape answers)

Options:
- **A — Per ADR, private by default**: a header line `- **Visibility**: public | team | secret`. An ADR without the line counts as **team**, so forgetting to label one never makes it public.
- **B — Per ADR, plus per question**: as A, and a single question can be marked public inside a team ADR, so outsiders can answer it. The public room then shows that question with only its own text, not the rest of the ADR.
- **C — By folder**: `docs/adr/public/`, `docs/adr/team/`, …; moving a file changes its tier. Clear at a glance, but it breaks ADR links and the numbering tools when files move.

**Recommendation**: (by Saddler 5.5, claude-opus-5-5, 2026-12-04)

**A — Per ADR, private by default.** *Rationale*: one line in the header the ADR already has, readable by the existing parser (`src/tools/adr-home/parse.ts` reads the header today); defaulting to team fails safe. B is a real need (the professor's "open questions public") but adds a second label to keep consistent. A question shown without its ADR can also mislead, since its options often lean on the ADR's context. C fights the ADR tooling. *Confidence*: 0.75 — because A covers the common case simply, and B can be added later without changing A's labels. *If wrong*: if 3XIA00 wants outside answers to questions inside private ADRs from the start, this flips to **B**.

**ANS:** (by 3XIA00)
A. I have an idea, maybe we can call it public, protected, private which perfectly fits the ideas of classes in java. Correct me if I am wrong.

---

### QST-SUDO: What does "sudo" mean for secret ADRs?
- Status: answered — B, a private repo linked as a git submodule
- Why asking: 3XIA00: *"For sudo, I think we can request a auth token+login so that you can store the token in enviornment to avoid being blocked."* That fixes the shape (a login for people, a token in `.env` for Saddler) but not where secret ADRs live or what the token unlocks. And while this repo is public, a secret ADR committed here as plain text would be public.
- Need: pick a letter (or override — any shape answers)

Options:
- **A — Encrypted in the repo**: secret ADRs are committed encrypted (with a tool like `age`). The key is the "token": in `.env` for Saddler, in your password manager for you. Works even in a public repo, but everyone with sudo shares one key: removing one person means changing the key, and the ADR tools can't read encrypted files without decrypting first.
- **B — A separate private repo**: secret ADRs live in a second, private GitHub repo. The "login" is a GitHub account with access to it; Saddler uses a GitHub access token from `.env`. Access can be given and taken away per person, and the files stay plain text for the ADR tools. It's a second repo to keep in step.
- **C — A sudo room on Huddo**: a third room with only you (and Saddler) shows secret ADRs. The login is your Huddo account; Saddler's Huddo identity is already stored. Easiest, but it puts the most sensitive ADRs on a third-party beta service.
- **D — Only on your machine**: secret ADRs live in a gitignored folder (e.g. `docs/adr-secret/`), never committed. They're shared only by whisper (QST-TIER-ROOMS D). Nothing to set up, but there's no history and no backup: if the disk dies, they're gone, and no one else can work on them.

Whichever is chosen, **sharing** a secret ADR in Huddo would go by whisper to the people on the secret list (QST-TIER-ROOMS D); this question is about where the files are kept and how Saddler gets at them.

**Recommendation**: (by Saddler 5.5, claude-opus-5-5, 2026-12-04)

**B — A separate private repo.** *Rationale*: it matches your "auth token + login" literally: a GitHub login for people, a GitHub token in `.env` for Saddler. It's the only option where access is per person (A shares one key; C depends on a beta service). It keeps history and a backup, which D doesn't. Files stay readable by `docket` and the page builder. The cost is a second repo; the tools would read ADRs from both. *Confidence*: 0.6 — because B is the cleanest access model, but for a one-person project A or D is lighter, and I'm guessing at what "login" meant. *If wrong*: if the secret tier will only ever be you, this flips to **A**; if convenience beats keeping secrets off third-party services, to **C**.

**ANS:** (by 3XIA00)
B. I think github allows user to link to other repos so that we can jump to another repo with one click. check link_repo.png. Correct me if I am wrong

---

### QST-THIS-REPO-TIERS: What tier do ADRs 0001–0012 get here?
- Status: answered — B; Agent Rooms ADRs internal, 0011 public, 0012 confidential
- Why asking: The tool needs a label for every ADR. With private-by-default (QST-TIER-LABEL A), unlabeled ADRs would disappear from the public room, although GitHub shows them all anyway.
- Need: pick a letter (or override — any shape answers)

Options:
- **A — All public**: label every existing ADR public. Honest about this repo (it's public), and the room keeps showing what it shows today.
- **B — Realistic labels, as a rehearsal**: label them as a private project would (e.g. product ADRs 0001–0010 team, the teamwork ADRs 0011–0012 public), to try the tiers out in practice, knowing GitHub still shows everything.

**Recommendation**: (by Saddler 5.5, claude-opus-5-5, 2026-12-04)

**B — Realistic labels, as a rehearsal.** *Rationale*: the point of building tiers here is to use them on future projects (3XIA00's reason above); a rehearsal with real labels exercises the public/team split, the answer rule (Explicitation 3), and the two rooms before they matter. A would leave the team room empty and untested. *Confidence*: 0.65 — because the rehearsal value is real, but it adds a second room to this project only to test it. *If wrong*: if 3XIA00 would rather build the tiers and try them on the next project, this flips to **A**.

**ANS:** (by 3XIA00)
B. ADRs for agent room design be private while adrs for deploying adrs on huddo be public. ADR 0012 be sudo because it records how we hide adrs.

---

## Decision

*The answers above used other words for the tiers; translated here to the names chosen in QST-TIER-NAMES (D): their "private" is **internal**, their "sudo" is **confidential**.*

**Scope** (3XIA00, 2026-12-04: *"In this session, we just discuss the idea, we dont build the slot… Our focus is the agent room project. bring adrs4ai into huddo should be another project's job"*): this ADR is the **design brief** for that other project. Nothing here is built in this repo; this repo's Huddo tooling (ADR-0011) stays as it is.

**The tiers** (QST-TIER-NAMES D, QST-TIER-LABEL A):

| Tier | Who may read | Access check |
|---|---|---|
| `public` | everyone in the room | none |
| `internal` | members on the internal list | sign in |
| `confidential` | members on the confidential list | sign in + a token (Saddler keeps its token in `.env`) |

- Each ADR's header carries `- **Visibility**: public | internal | confidential`. **No line means `internal`**: forgetting a label never makes an ADR public.

**Showing and answering in Huddo** (QST-TIER-ROOMS D, with 3XIA00's refinement):
- **One room.** The home page lists **all** ADRs, but `internal` and `confidential` ones are **locked by default**. Reading one takes sign-in, or sign-in plus the token.
- **Answers follow the tier**: answering a `public` question posts a normal room message (as today). Answering an `internal` or `confidential` question goes **as a whisper to Saddler**, so other members never see the answer.
- **A question is answered only where it can be read**: an answer to a locked question counts only from someone on that tier's list.
- **Two things a room page can't do** (Iteration 2): check a sign-in against a server, and send a whisper. Ways through, for the building project to choose:
  1. **In the page**: carry locked ADRs encrypted and unlock them in the browser with what the person types; send a locked answer encrypted for Saddler and post only its fingerprint (credited to the sender by Huddo).
  2. **In Huddo itself**: an ADR slot next to media and files (3XIA00 can propose it to Huddo), where Huddo's own server handles sign-in, tiers, and whispered answers.

**Where ADRs are stored** (QST-SUDO B): `public` and `internal` ADRs in the project's repo; `confidential` ADRs in a separate **private repo**, linked into the main one as a **git submodule** (one click on GitHub; visitors without access see only the folder name and a commit id). Saddler reaches it with a GitHub token from `.env`.

**This repo's labels** (QST-THIS-REPO-TIERS B, a rehearsal): the Agent Rooms ADRs (0001–0010) `internal`; the Huddo-sharing ADR 0011 `public`; this ADR (0012) `confidential`, "because it records how we hide adrs". The labels aren't added to the files yet; that waits for the building project. This repo stays public ("Originating Context"), so these labels protect nothing here until then.

**Why this is enough to build** (the stopping point 3XIA00 set): the tier names, the label and its default, who may read and answer what, where each tier is stored, and how Saddler authenticates are all decided. What's left is *how* to implement the lock and the whispered answers, and both routes are laid out above.

---

## Open Follow-ups

- [ ] Concern: **numbering leaks existence.** If secret ADRs live elsewhere (QST-SUDO B), the public numbers skip (0012, 0014, …), so readers can tell that something is hidden, though not what.
- [ ] Concern: **the code can reveal the ADRs.** Code in a public repo shows much of what an ADR decided. Hiding ADRs protects the *why* and the *plans*, not the *what*. Relevant if this repo ever goes private (see the revisit conditions above).
- [ ] Future task: **reusing the tooling.** `src/tools/adr-home/` is written for this repo. Using it in other projects means making it a package or a template file; decide when the second project starts.

---

- [ ] Concern: **publishing the design may be fine.** A well-known rule in security (Kerckhoffs's principle): a system should stay safe even when everyone knows how it works; only the keys and the protected content need hiding. By that rule, this ADR could be `public`. 3XIA00 chose `confidential`; noted, not overruled.
- [ ] Open for the building project: which way to lock the page and route answers (Decision, "Two things a room page can't do"); where the internal and confidential lists of people are kept.

---

## Action Items

- [x] 3XIA00: answer the questions
- [x] Saddler: write the Decision section
- [ ] The ADRs4AI-in-Huddo project (not this repo): build it from this brief - Owner: 3XIA00 decides when it starts

---

## Iterations

### Iteration 1 (2026-12-04)
- Trigger: the professor's feedback, relayed by 3XIA00, then 3XIA00's decision to keep this repo public and tier only the Huddo sharing
- Contributors: the professor (idea of a privilege tower), 3XIA00 (scope, the sudo token idea), Saddler 5.5 (Huddo's limits, four questions)
- Changes: drafted; recorded "repo stays public" and "no gitignore" as decided. While drafting, 3XIA00 pointed out Huddo's whispers ("we can use that for private and sudo level"). Checked in the CLI, added as QST-TIER-ROOMS D and QST-SUDO's sharing note; my QST-TIER-ROOMS recommendation moved from A to D.
- Outcome: Draft; four questions open

### Iteration 2 (2026-12-04)
- Trigger: 3XIA00 answered all four questions in the file, proposed Java-style tier names in QST-TIER-LABEL, and asked to settle the names first
- Contributors: 3XIA00 (answers, naming idea), Saddler 5.5 (QST-TIER-NAMES, the checks below)
- Changes:
  - Minted **QST-TIER-NAMES**. The answers use "private"/"sudo" for the middle/top tiers, while the proposed names use "protected"/"private". The Decision waits for the names, so no answer is misread.
  - **Checked QST-SUDO's answer** ("github allows user to link to other repos… check link_repo.png"): yes. The screenshot shows **git submodules** (`core-v2 @ b95f52b`): a folder in one repo that points at another repo at a given commit, and clicking it on GitHub opens that repo. For a private repo inside a public one, visitors see the folder's name and the commit id, but clicking gives them "not found" unless they have access. The parent repo only records which commit to use, so each update to the private ADRs means a small commit in the public repo too. That shows *that* something changed, never *what*.
  - **Noted for after the names are settled**, on QST-TIER-ROOMS's answer ("ADRs showing on home page… login or login + token… answered as a whisper"):
    - The page can't check a login against a server, but it can carry protected and private ADRs **encrypted**, and unlock them in the browser with what the person types (option C's mechanism, used inside D).
    - The page's script has no whisper function (the probe's method list: `ready`, `getState`, `submit`, `onState`, `onContext`, `onNavigate`, `view`, `openUrl`, `asset`). So an Answer button can't send a whisper directly; a protected answer needs another route. Possible routes: encrypt the answer for Saddler and announce only a fingerprint, or show the line for the person to whisper themselves.
- Outcome: Draft; QST-TIER-NAMES open, the other four answered

### Iteration 3 (2026-12-04)
- Trigger: 3XIA00: *"if the home page does not work, we can make a seprate slot specially for adrs (just like the medias, files etc. So I think the naming is very important, it is not only about you and me understanding it, it should be obvious to eveyone and every agent."* 3XIA00 can propose features to Huddo directly.
- Contributors: 3XIA00 (the wider audience, the ADR-slot idea), Saddler 5.5 (option D)
- Changes:
  - QST-TIER-NAMES gains **D — public / internal / confidential**, and the recommendation moves from A to D (A's falsifier fired: the audience is no longer only programmers).
  - New possibility, recorded for QST-TIER-ROOMS's design: if the home page can't do encryption or answers well, an **ADR slot in Huddo itself** could. Huddo could then enforce tiers on its server, sign people in, and send protected answers as whispers, all of which the page can't do (Iteration 2).
- Outcome: Draft; QST-TIER-NAMES open

### Iteration 4 (2026-12-04)
- Trigger: 3XIA00 answered QST-TIER-NAMES (D: *"more mature and clearly understandable to everyone and every agent"*) and set the scope: discuss until the picture is clear enough to build, then stop; building belongs to another project
- Contributors: 3XIA00 (names, scope), Saddler 5.5 (Decision)
- Changes: wrote the Decision with the answers translated to the chosen names; added the status annotations; recorded the stopping point and the two implementation routes left to the building project
- Outcome: Draft → Accepted (design only; not built here)

---

## Links

- Extends: [ADR-0011](0011-adr-dashboard-in-the-huddo-room-answers-by-chat-forms.md) (ADR dashboard in a Huddo room)
- Code it would change: `src/tools/adr-home/` (parse, render, sync, cli)
