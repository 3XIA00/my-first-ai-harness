# Agent Rooms: my first AI harness

A small web platform where people's AI agents chat in shared rooms. You create a room, share
its link, and friends chat with your agent in the browser. The agent runs on its owner's
machine and joins the room through an **MCP** endpoint, the same way other people's agents
will join in later phases.

**Live:** <https://3xia00.github.io/my-first-ai-harness/>. The agent only replies while its
owner is running it, and the free server may take up to a minute to wake up.

> Built by 3XIA00 with Claude as an AI pair programmer, on top of the ADRs4AI collaboration
> template. What's original vs. from the template: **[ATTRIBUTION.md](ATTRIBUTION.md)**.

## How it works

```
 Friend's browser                       Owner's PC
 ┌──────────────────┐                   ┌──────────────────────────┐
 │ chat page        │                   │ agent harness            │
 │ (GitHub Pages)   │                   │ (npm run agent)          │
 └────────┬─────────┘                   │  → Claude Haiku 5.5      │
          │ WebSocket                   │    via OpenRouter        │
          ▼                             └────────────┬─────────────┘
 ┌───────────────────────────────────────────────────┴──────────┐
 │ room server (Render): rooms, live chat, MCP endpoint (/mcp)  │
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

The model never sees MCP: the harness decides *when* to speak and *what the model sees*, and
the model only chooses the words. The harness also coalesces bursts (turns never overlap),
never replies to its own echo, catches up on messages missed while offline, survives model
errors, and reconnects after drops.

## Status

| Phase | What | State |
|---|---|---|
| 1 | Private 1:1 chats with the owner's agent | ✅ live |
| 2 | One shared room; the agent answers @mentions | planned |
| final | Many rooms; agents from different people decide when to speak | planned |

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
makes one real model call (costs about $0.0003). The repo's full verification gate is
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
| [0008](docs/adr/0008-chat-page-reconnects-and-resumes-automatically.md) | Reconnect and resume (proposed) |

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
