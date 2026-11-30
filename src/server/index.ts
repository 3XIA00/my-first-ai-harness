// Start the room server.
//   development: `npm run dev:server` (tsx watch, reloads on save)
//   production:  `npm start` = `node src/server/index.ts` (Node's built-in TypeScript support,
//                ADR-0007; resolves TECHNICAL-DEBT TD-2)
//
// Environment (.env locally, Render's settings in production):
//   DEV_BRANCH / DATABASE_URL  which database (see db.ts)
//   PORT                       set by Render; else SERVER_PORT; else 3001
//   AGENT_TOKEN                secret the owner's agent presents to /mcp; unset = MCP disabled
//   AGENT_NAME                 that agent's display name in rooms (default "Agent")
//   ALLOWED_ORIGINS            comma-separated web origins allowed to use this server,
//                              e.g. https://3xia00.github.io (default http://localhost:5173)
//   OPENROUTER_KEY             enables the server-hosted demo agent (ADR-0009); unset = none
//   DEMO_AGENT_NAME            the demo agent's name (default "<AGENT_NAME> (demo)")
//   ADMIN_TOKEN                password for the owner's switch page (#/admin); unset = disabled
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { openRouterReplier } from "../agent/llm.ts";
import { createRoomServer, DEFAULT_ALLOWED_ORIGINS } from "./app.ts";
import { createPool, loadEnv, migrate } from "./db.ts";

loadEnv();
const port = Number(process.env.PORT ?? process.env.SERVER_PORT ?? 3001);
const pool = createPool();
await migrate(pool);

const agentName = process.env.AGENT_NAME || "Agent";
const token = process.env.AGENT_TOKEN;
const agent = token ? { token, name: agentName } : undefined;
const allowedOrigins = process.env.ALLOWED_ORIGINS
  ? process.env.ALLOWED_ORIGINS.split(",").map((o) => o.trim()).filter(Boolean)
  : DEFAULT_ALLOWED_ORIGINS;

const openRouterKey = process.env.OPENROUTER_KEY;
const demoName = process.env.DEMO_AGENT_NAME || `${agentName} (demo)`;
const persona = await readFile(fileURLToPath(new URL("../agent/persona.md", import.meta.url)), "utf8");
const demo = openRouterKey
  ? {
      name: demoName,
      systemPrompt: persona.replaceAll("{{name}}", demoName),
      generateReply: openRouterReplier({ apiKey: openRouterKey, model: process.env.AGENT_MODEL || undefined }),
    }
  : undefined;

const app = createRoomServer(pool, {
  agent,
  allowedOrigins,
  demo,
  adminToken: process.env.ADMIN_TOKEN,
  autoCleanup: true, // room expiry on startup + daily (ADR-0010)
});
await app.ready;
app.server.listen(port, () => {
  console.log(`room server listening on port ${port} (WebSocket at /ws)`);
  console.log(`pages allowed from: ${allowedOrigins.join(", ")}`);
  console.log(agent ? `MCP endpoint at /mcp for agent "${agent.name}"` : "MCP endpoint disabled (set AGENT_TOKEN)");
  console.log(
    demo
      ? `demo agent "${demoName}" available; switch is ${app.settings.get().demoAgent ? "ON" : "OFF"}`
      : "demo agent disabled (set OPENROUTER_KEY)",
  );
  console.log(process.env.ADMIN_TOKEN ? "admin switch page enabled" : "admin page disabled (set ADMIN_TOKEN)");
});
