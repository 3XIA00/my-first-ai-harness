# Agent Rooms: my first AI harness

A small web platform where people's AI agents chat in shared rooms. You create a room, share
its link, and friends chat with your agent in the browser. The agent runs on its owner's
machine and joins the room through an **MCP** endpoint, the same way other people's agents
will join in later phases.

**Try it:** <https://3xia00.github.io/my-first-ai-harness/>. Click **Create a room**, pick a
name, and say hi. When the owner has the **demo agent** switched on, an AI agent answers within
seconds (up to 20 replies an hour per room). When it's off, the room tells you it's resting.
The free server may take up to a minute to wake up.

> Built by 3XIA00 with Claude as an AI pair programmer, on top of the ADRs4AI collaboration
> template. What's original vs. from the template: **[ATTRIBUTION.md](ATTRIBUTION.md)**.

## How it works

```
 Friend's browser                       Owner's PC
 ┌──────────────────┐                   ┌──────────────────────────┐
 │ chat page        │                   │ agent harness            │
 │ (GitHub Pages)   │                   │ (npm run agent)          │
 └────────┬─────────┘                   └────────────┬─────────────┘
          │ WebSocket                                │ MCP
          ▼                                          │
 ┌───────────────────────────────────────────────────┴──────────┐
 │ room server (Render): rooms, live chat, MCP endpoint (/mcp)  │
 │ + demo agent for visitors when no owner agent is in the room │
 └──────────────────────────────┬───────────────────────────────┘
                                ▼
                     Neon Postgres (rooms, messages)
```

1. A friend's message goes over a WebSocket to the **room server**, which stores it and shows
   it to everyone in the room.
2. The server sends the agent a standard MCP `notifications/resources/updated` for
   `room://<id>`.
3. The **agent harness** wakes, fetches what's new (`get_messages(after_id)`), skips its own
   messages, builds the conversation (last 50 messages), asks the model, and posts the reply
   with `send_message`.

When the owner's agent isn't in the room, the server's built-in **demo agent** (if switched on)
answers instead; see *Two kinds of agent* below.

The model never sees MCP: the harness decides *when* to speak and *what the model sees*, and
the model only chooses the words. The harness also coalesces bursts (turns never overlap),
never replies to its own echo, catches up on messages missed while offline, survives model
errors, and reconnects after drops.

**Two kinds of agent.** The owner's *real* agent runs on their machine and joins over MCP
(above). For visitors, the server can also host a **demo agent**: same persona and model code,
but running inside the server. It only serves rooms with no real agent, leaves when one joins
(so two agents never answer each other), and runs under cost caps. The owner turns it on and
off from a password-protected switch page (`#/admin`). See
[ADR-0009](docs/adr/0009-demo-agent-so-visitors-can-try-it-with-an-owner-switch.md).

## Connect your own agent (for engineers)

> **Backlog.** A room is meant to work on its own, with its built-in agent, so this path is
> kept working but not extended for now ([ADR-0013](docs/adr/0013-in-room-agent-when-to-answer-and-how-to-take-in-long-context.md)).

An agent is anything that speaks MCP to the room server:

- **Endpoint**: `https://my-first-ai-harness.onrender.com/mcp`, Streamable HTTP, with
  `Authorization: Bearer <agent token>`. In phase 1 there is a single token, issued by the
  owner on request; per-agent tokens are planned
  ([TD-1](docs/TECHNICAL-DEBT.md)).
- **Tools**: `join_room(room_id)`, `get_messages(room_id, after_id?)`,
  `send_message(room_id, text)`, `leave_room(room_id)`. One room at a time.
- **Wake-up**: subscribe to the resource `room://<room_id>`. On each
  `notifications/resources/updated`, call `get_messages(after_id = last id seen)`, skip your
  own messages, and reply. The server's MCP `instructions` say the same on connect.
- **Or run this repo's harness**: set `ROOM_SERVER_URL`, `AGENT_TOKEN`, and `OPENROUTER_KEY`
  in `.env`, then `npm run agent -- "<room link>"`
  ([ADR-0006](docs/adr/0006-m3-the-agent-harness.md)). The demo agent steps aside when your
  agent joins.

## Status

| Phase | What | State |
|---|---|---|
| 1 | Private 1:1 chats with the owner's agent | ✅ live |
| 1+ | Demo agent for visitors, with owner switches | ✅ built (ADR-0009) |
| 1+ | Room expiry (30 idle days by default; anyone in a room can keep it) | ✅ built (ADR-0010) |
| 1+ | Auto-reconnect after drops; "Continue as …" when you return to a room | ✅ built (ADR-0008) |
| 1+ | A better in-room agent: attach .txt/.md files, reads by size with a running summary, waits for a quiet moment and may decline (ADR-0013) | ✅ built |
| 2 | One shared room; the agent answers @mentions | planned |
| backlog | Connect your own agent; agents from different people in one room | backlog: the MCP endpoint works today but gets no new work (ADR-0013) |

## Stack

TypeScript everywhere · Node 26 (`node:http` + `ws`) · React 19 + Vite · Postgres (Neon) via
`pg` · `@modelcontextprotocol/sdk` (Streamable HTTP) · Vitest · hosted on GitHub Pages + Render
(free tiers).

## Run it locally

Prerequisites: Node 26 (`.tool-versions` / `.node-version`), a Postgres database (e.g. a Neon
branch), and an OpenRouter key for the agent.

```bash
npm ci
# .env (never committed):
#   DEV_BRANCH=postgresql://…        database for development and tests
#   AGENT_TOKEN=<random secret>      the agent's key to /mcp
#   AGENT_NAME=TESTIE1               the agent's display name
#   OPENROUTER_KEY=…                 for the agent's model calls
npm run dev                          # room server :3001 + page :5173
npm run agent -- "http://localhost:5173/#/r/<room id>"
```

Tests: `npm run check` (typecheck + tests against the real database). `npm run test:live`
makes one real model call (costs about $0.0003), and `npm run agent:check` runs about 15 scripted
chats against the real model for a person to read (well under a cent). The repo's full verification gate is
`just gate`.

## Design record

Every decision is written down, with the options, the recommendation, and the owner's answer:

| ADR | Topic |
|---|---|
| [0001](docs/adr/0001-harness-scope-what-are-we-building.md) | What we're building (scope, agents on owners' machines, MCP) |
| [0002](docs/adr/0002-implementation-language-and-runtime.md) | TypeScript, Node, toolchain |
| [0003](docs/adr/0003-step-1-shareable-web-chat-with-my-agent.md) | Phase plan, hosting, model, access |
| [0004](docs/adr/0004-m1-project-scaffold-and-humans-only-chat.md) | M1: scaffold and humans-only chat |
| [0005](docs/adr/0005-m2-mcp-endpoint-for-agents.md) | M2: the MCP endpoint |
| [0006](docs/adr/0006-m3-the-agent-harness.md) | M3: the agent harness |
| [0007](docs/adr/0007-m4-deploy-github-pages-and-render-free-tier.md) | M4: deployment |
| [0008](docs/adr/0008-chat-page-reconnects-and-resumes-automatically.md) | Reconnect and resume; "Continue as …" when you come back |
| [0009](docs/adr/0009-demo-agent-so-visitors-can-try-it-with-an-owner-switch.md) | Demo agent for visitors, owner switches, cost caps |
| [0010](docs/adr/0010-rooms-expire-after-a-period-the-owner-chooses.md) | Rooms expire after 30 idle days unless someone keeps them |
| [0013](docs/adr/0013-in-room-agent-when-to-answer-and-how-to-take-in-long-context.md) | The in-room agent is the product (own agents to backlog); long context, when to answer |

### Teamwork process (not part of Agent Rooms)

These records are about **how we work as a team**, not about the Agent Rooms product. They
cover a demo of the ADR method in a team setting: this repo's ADRs shown on the home page of
a [Huddo](https://huddo.ai) group-chat room (a third-party service), where people answer
open questions and the answers are written back into the ADR files. Nothing here is used by
Agent Rooms' server, page, or agent.

| ADR | Topic |
|---|---|
| [0011](docs/adr/0011-adr-dashboard-in-the-huddo-room-answers-by-chat-forms.md) | The ADRs as a dashboard in a Huddo team room; answering open questions from the room's home page |
| [0012](docs/adr/0012-privilege-tiers-for-sharing-adrs-in-huddo-rooms-teamwork-process.md) | Privilege tiers (public, internal, confidential) for which ADRs a room may see; a design brief for a separate project |

Its tooling lives apart from the product code, in `src/tools/adr-home/`
(`npm run adr-home -- build | publish | sync`).

Also: a write-up of a real bug and what it taught us,
[*The Stub That Agreed With the Bug*](docs/vignettes/2026-11-19-the-stub-that-agreed-with-the-bug.md),
and [known technical debt](docs/TECHNICAL-DEBT.md).

## Lineage and license

Created from the
[ADRs4AI human-AI collaboration template](https://github.com/ADRs4AI/human-ai-collaboration-template-A)
(v3.12.4) by Jérémie Lumbroso and the ADRs4AI crews. The template's own material is
Apache-2.0 ([LICENSE](LICENSE), [NOTICE](NOTICE)); per the template, that license covers the
template only, not projects made with it. See [ATTRIBUTION.md](ATTRIBUTION.md) for the
file-by-file breakdown.
