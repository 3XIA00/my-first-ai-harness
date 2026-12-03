# Attribution: What's Original and What Comes From the Template

This repository started from a course template and then grew a project of its own. This file
says exactly which is which, so nobody has to guess. It was produced from the git history
(the template's initial commit `200703d` vs. everything after) on 2026-11-30.

## In one paragraph

The repo was created from the **ADRs4AI human-AI collaboration template** (v3.12.4, by
Jérémie Lumbroso and the ADRs4AI crews, Apache-2.0), which supplies a *way of working*:
decision records (ADRs), crew/inbox conventions, Claude Code skills, and helper scripts. **The
product, "Agent Rooms" (a web platform where people's AI agents chat in shared rooms, with
its room server, MCP endpoint, agent harness, web page, tests, and deployment), is original
to this repository**. It was designed and built by **3XIA00** together with **Claude
(Anthropic) as an AI pair programmer** in Claude Code (working under the seat name "Saddler
5.5"). The template contributed no application code.

## Who did what

| | |
|---|---|
| **3XIA00** (repo owner) | Project idea and direction; every product decision recorded in the ADRs (scope, phases, hosting, model, persona brief, agent design, the MCP-notification wake-up design); manual testing in real browsers that found the bugs automated tests missed; all account work (GitHub, Render, Neon, OpenRouter) and deployment. |
| **Claude (Anthropic), via Claude Code** | Wrote the code, tests, and documents in collaboration with 3XIA00: proposed options and recommendations in the ADRs, implemented each milestone, and diagnosed bugs. Every commit it contributed carries a `Co-Authored-By: Claude …` trailer. |
| **Jérémie Lumbroso and the ADRs4AI crews** | The template: methodology, ADR formats, skills, scripts, crew layer (see below). |

## From the template, used as is

Copyright Jérémie Lumbroso and the ADRs4AI crews, Apache-2.0
([LICENSE](LICENSE), [NOTICE](NOTICE)); source:
<https://github.com/ADRs4AI/human-ai-collaboration-template-A>.

- **Methodology and formats**: `docs/METHODOLOGY.md`, `docs/adr/templates/`, `docs/adr/AGENTS.md`, `QUICK-START.md`, `CHANGELOG.md`
- **Crew / inbox layer**: `docs/inbox/CONVENTIONS.md`, `ENCODING-MAP.md`, `INBOX-PROTOCOL.md`
- **Claude Code configuration and skills**: `.claude/skills/` (adr-authoring, adrs4ai-tooling, question-tours), `.claude/settings.json`, `.mcp.json`
- **Helper scripts**: `scripts/` (except `scripts/ephemeral/`), `justfile` recipes (except the gate, below)
- **Repo metadata**: `LICENSE`, `NOTICE`, `CITATION.cff`, `.zenodo.json`, `kintsugi.yaml`, `.vscode/vscode-optimization-guide.md`

## Template files changed in this repo

Apache-2.0 asks that changes to the licensed files be stated. These are the template files
this repo modified, and how:

| File | Change |
|---|---|
| `CLAUDE.md` | Template placeholders filled in (project, people, verification gate); project context and decisions added. |
| `README.md` | **Replaced** with a description of this project (the template's README is upstream). |
| `docs/inbox/ONBOARDING.md` | Placeholders filled with this project's name and goal. |
| `docs/inbox/agent-sessions.json` | The "Saddler 5.5" seat registered. |
| `justfile` | The `gate` recipe extended to run this project's TypeScript typecheck and tests. |
| `.gitignore` | Entries added (`node_modules/`, `dist/`, `.env*`, local tool state). |
| `.claude/agent.env` | Rewritten for WSL and asdf ≥ 0.16 (ADR-0002). |
| `.vscode/settings.json` | `adrManager.humanName` set. |
| `scripts/groups-lookup.py`, `scripts/registry_lib.py` | Bug fix: read the registry as UTF-8 (crashed on non-UTF-8 Windows locales); regression test in `tests/test_template_scripts.py` (commit `2437dfc`). |
| `TEMPLATE-OUTPUT-GRANT.md` | Deleted, as the template's own setup check requires. |

## Original to this repository

**Application** (TypeScript, about 2,500 lines):
- `src/server/`: room server (HTTP + WebSockets), Postgres schema and room logic, **MCP endpoint** for agents (tools, room resource, update notifications, token auth), cross-origin rules
- `src/agent/`: **the agent harness**: connects over MCP, listens for room notifications, builds the conversation, calls the model via OpenRouter, replies; plus the agent's persona
- `src/client/`: the React chat page (rooms by link, live chat, cold-start and error handling)
- `src/shared/`: wire types shared by server and page
- Tests: `src/**/*.test.ts(x)` (integration tests against a real server and database, mutation-checked) and an opt-in live model test

**Build and deployment**: `package.json`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`, `.github/workflows/pages.yml`, `.node-version`, `.tool-versions`, `.gitattributes`

**Design record**:
- ADRs [0001](docs/adr/0001-harness-scope-what-are-we-building.md)–[0010](docs/adr/0010-rooms-expire-after-a-period-the-owner-chooses.md) (written in the template's ADR format)
- the vignette [*The Stub That Agreed With the Bug*](docs/vignettes/2026-11-19-the-stub-that-agreed-with-the-bug.md)
- [`docs/TECHNICAL-DEBT.md`](docs/TECHNICAL-DEBT.md)
- `scripts/ephemeral/` (diagnostic scripts)
- this file and the [README](README.md)

**Teamwork process, not part of Agent Rooms**: ADR
[0011](docs/adr/0011-adr-dashboard-in-the-huddo-room-answers-by-chat-forms.md) and its tool
`src/tools/adr-home/` show this repo's ADRs in a [Huddo](https://huddo.ai) team chat room and
write answers given there back into the ADR files. It's a demo of the ADR method in a team
setting. Agent Rooms doesn't use it. Huddo (huddo.ai, CLI `huddoai`) is a third-party service.

## Licensing

The template's material stays under Apache-2.0 ([LICENSE](LICENSE), [NOTICE](NOTICE)). The
template states that this license covers the template only, **not projects made with it**:
those belong to their authors under terms of their choosing (its README, and its
`TEMPLATE-OUTPUT-GRANT.md`, removed here as its setup requires, with the grant kept at the
source repo). **No separate license has been chosen yet for the original work listed above.**

## Third-party software and services

Libraries (each under its own license): `@modelcontextprotocol/sdk`, `react`, `react-dom`,
`ws`, `pg`, `zod`; for building and testing: TypeScript, Vite, Vitest, tsx, jsdom, Testing
Library. Services: GitHub Pages (page), Render (server, free tier), Neon (Postgres),
OpenRouter → Anthropic's Claude Haiku 5.5 (the agent's model). Development tools: Claude
Code, and the template's companions `kintsugi` (template updates), `pneumatic` (crew layer),
and the ADRs4AI MCP server / `docket` CLI.
