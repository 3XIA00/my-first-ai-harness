// The room server: plain node:http for the two HTTP routes, `ws` for live chat (ADR-0004).
//
// HTTP
//   POST /api/rooms           → { roomId }   create a room; its id is the shareable link
//   GET  /api/health          → { ok: true }
//   GET  /api/status          → { demoAgent } whether the demo agent is on (ADR-0009)
//   GET  /api/admin/settings  → switches + today's demo usage   (Bearer ADMIN_TOKEN)
//   POST /api/admin/settings  ← { demoAgent?, leaveOnRealAgent? } (Bearer ADMIN_TOKEN)
//   /mcp                                     the MCP endpoint agents connect to (ADR-0005, mcp.ts)
// WebSocket at /ws — see src/shared/protocol.ts for the messages.
import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type pg from "pg";
import { WebSocketServer, type WebSocket } from "ws";
import type {
  AdminSettingsResponse,
  CleanupResponse,
  RoomExpiry,
  ChatMessage,
  ClientEvent,
  CreateRoomResponse,
  Participant,
  ServerEvent,
  StatusResponse,
} from "../shared/protocol.ts";
import { DemoAgent, type DemoAgentOptions } from "./demo-agent.ts";
import { McpEndpoint, type AgentConfig } from "./mcp.ts";
import { RoomError, RoomService } from "./rooms.ts";
import { SettingsStore, type OwnerSettings } from "./settings.ts";

export interface RoomServer {
  server: Server;
  rooms: RoomService;
  settings: SettingsStore;
  demo: DemoAgent | undefined;
  /** Resolves once the owner's switches are loaded from the database. */
  ready: Promise<void>;
  /** Delete expired rooms now, per the current setting (ADR-0010). Returns rooms deleted. */
  cleanup(): Promise<number>;
  close(): Promise<void>;
}

export const CLEANUP_EVERY_MS = 24 * 60 * 60_000; // daily (ADR-0010: Neon compute budget)

export interface RoomServerOptions {
  /** The (phase 1: single) agent allowed to connect over MCP. Without it, /mcp is disabled. */
  agent?: AgentConfig;
  /**
   * Web origins whose pages may use this server (ADR-0007), e.g. the GitHub Pages site.
   * Default: the local Vite dev server.
   */
  allowedOrigins?: string[];
  /** The server-hosted demo agent (ADR-0009). Without it, there is no demo agent. */
  demo?: DemoAgentOptions;
  /** Password for /api/admin/*. Without it, the admin endpoints are disabled. */
  adminToken?: string;
  /** Keeps this server's switches separate from others sharing the database (tests). */
  settingsScope?: string;
  /**
   * Run the room-expiry cleanup on startup and daily (ADR-0010). The production entry point
   * turns it on; tests call cleanup() explicitly instead, so one test file's server can't
   * delete another file's deliberately aged rooms mid-test.
   */
  autoCleanup?: boolean;
}

export const DEFAULT_ALLOWED_ORIGINS = ["http://localhost:5173"];

interface Context {
  rooms: RoomService;
  settings: SettingsStore;
  demo: DemoAgent | undefined;
  allowed: Set<string>;
  adminToken: string | undefined;
  cleanup: () => Promise<number>;
}

export function createRoomServer(pool: pg.Pool, options: RoomServerOptions = {}): RoomServer {
  const rooms = new RoomService(pool);
  const mcp = new McpEndpoint(rooms, options.agent);
  const settings = new SettingsStore(pool, options.settingsScope);
  const demo = options.demo ? new DemoAgent(rooms, settings, options.demo) : undefined;
  demo?.start();
  const cleanup = async () => {
    const days = settings.get().roomExpiryDays;
    return days == null ? 0 : rooms.deleteExpiredRooms(days);
  };
  const ctx: Context = {
    rooms,
    settings,
    demo,
    allowed: new Set(options.allowedOrigins ?? DEFAULT_ALLOWED_ORIGINS),
    adminToken: options.adminToken,
    cleanup,
  };
  const ready = settings.load().then(async () => {
    if (!options.autoCleanup) return;
    // Before the server answers anything, so a visitor never reaches a room that should be
    // gone (ADR-0010 Explicitation 4).
    const deleted = await cleanup();
    if (deleted) console.log(`room expiry: deleted ${deleted} room(s) on startup`);
  });
  const cleanupTimer = options.autoCleanup
    ? setInterval(() => {
        cleanup()
          .then((n) => n && console.log(`room expiry: deleted ${n} room(s)`))
          .catch((err) => console.error("room expiry cleanup failed:", err));
      }, CLEANUP_EVERY_MS)
    : undefined;
  cleanupTimer?.unref();
  const allowed = ctx.allowed;
  const server = createServer((req, res) => {
    const handler = req.url?.split("?")[0] === "/mcp" ? mcp.handle(req, res) : handleHttp(ctx, req, res);
    handler.catch((err) => {
      console.error("HTTP handler failed:", err);
      if (!res.headersSent) sendJson(res, 500, { error: "Internal error" });
    });
  });

  // Browsers don't apply CORS to WebSockets, so the server checks the page's origin itself.
  // No Origin header = not a browser page (agent, tests, scripts): allowed.
  const wss = new WebSocketServer({
    server,
    path: "/ws",
    verifyClient: ({ origin }: { origin?: string }) => !origin || allowed.has(origin),
  });
  wss.on("connection", (socket) => handleSocket(rooms, settings, Boolean(demo), socket));

  return {
    server,
    rooms,
    settings,
    demo,
    ready,
    cleanup,
    close: async () => {
      clearInterval(cleanupTimer);
      demo?.stop();
      await demo?.idle();
      await mcp.closeAll();
      await new Promise<void>((resolve, reject) => {
        for (const client of wss.clients) client.terminate();
        wss.close();
        server.closeAllConnections();
        server.close((err) => (err ? reject(err) : resolve()));
      });
    },
  };
}

async function handleHttp(ctx: Context, req: IncomingMessage, res: ServerResponse) {
  const { rooms, allowed } = ctx;
  // CORS (ADR-0007): the page on GitHub Pages is a different origin from this server.
  const origin = req.headers.origin;
  if (origin && !allowed.has(origin)) {
    // CORS alone only stops a foreign page from *reading* the answer; the request would still
    // run (e.g. create a room). Refuse it outright. No Origin = not a browser page: allowed.
    return sendJson(res, 403, { error: "This site isn't allowed to use this server." });
  }
  if (origin) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
  if (req.method === "OPTIONS") {
    res.setHeader("Access-Control-Allow-Methods", "GET, POST");
    // The admin page sends a password header and a JSON body, so it needs a preflight.
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
    res.writeHead(204);
    return res.end();
  }
  if (req.method === "POST" && req.url === "/api/rooms") {
    const body: CreateRoomResponse = { roomId: await rooms.createRoom() };
    return sendJson(res, 201, body);
  }
  if (req.method === "GET" && req.url === "/api/health") {
    return sendJson(res, 200, { ok: true });
  }
  if (req.method === "GET" && req.url === "/api/status") {
    const body: StatusResponse = { demoAgent: Boolean(ctx.demo) && ctx.settings.get().demoAgent };
    return sendJson(res, 200, body);
  }
  if (req.url === "/api/admin/settings" || req.url === "/api/admin/cleanup") return handleAdmin(ctx, req, res);
  sendJson(res, 404, { error: "Not found" });
}

/** The owner's switches (ADR-0009 QST-DEMO-SWITCH = B, ADR-0010), behind ADMIN_TOKEN. */
async function handleAdmin(ctx: Context, req: IncomingMessage, res: ServerResponse) {
  if (!ctx.adminToken) return sendJson(res, 503, { error: "Admin disabled: set ADMIN_TOKEN on the server." });
  if (!bearerMatches(req.headers.authorization, ctx.adminToken)) {
    return sendJson(res, 401, { error: "Wrong admin password." });
  }
  if (req.url === "/api/admin/cleanup") {
    if (req.method !== "POST") return sendJson(res, 405, { error: "Use POST." });
    const body: CleanupResponse = { deleted: await ctx.cleanup() };
    return sendJson(res, 200, body);
  }
  if (req.method === "POST") {
    let patch: Partial<OwnerSettings>;
    try {
      patch = parseSettingsPatch(await readBody(req));
    } catch (err) {
      return sendJson(res, 400, { error: (err as Error).message });
    }
    await ctx.settings.update(patch);
  } else if (req.method !== "GET") {
    return sendJson(res, 405, { error: "Use GET or POST." });
  }
  const body: AdminSettingsResponse = {
    ...ctx.settings.get(),
    demoAvailable: Boolean(ctx.demo),
    repliesToday: (await ctx.demo?.repliesToday()) ?? 0,
    perDay: ctx.demo?.limits.perDay ?? 0,
    perRoomPerHour: ctx.demo?.limits.perRoomPerHour ?? 0,
    roomCount: await ctx.rooms.countRooms(),
  };
  sendJson(res, 200, body);
}

function parseSettingsPatch(text: string): Partial<OwnerSettings> {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("Body must be JSON.");
  }
  const patch: Partial<OwnerSettings> = {};
  const d = (data ?? {}) as Record<string, unknown>;
  for (const key of ["demoAgent", "leaveOnRealAgent"] as const) {
    if (key in d) {
      if (typeof d[key] !== "boolean") throw new Error(`${key} must be true or false.`);
      patch[key] = d[key];
    }
  }
  if ("roomExpiryDays" in d) {
    const v = d.roomExpiryDays;
    if (v !== null && !(Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 3650)) {
      throw new Error("roomExpiryDays must be null (never) or a whole number of days from 1 to 3650.");
    }
    patch.roomExpiryDays = v as number | null;
  }
  return patch;
}

async function readBody(req: IncomingMessage, limit = 10_000): Promise<string> {
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > limit) throw new Error("Body too large.");
  }
  return body;
}

function bearerMatches(header: string | undefined, token: string): boolean {
  const presented = Buffer.from(header ?? "");
  const expected = Buffer.from(`Bearer ${token}`);
  return presented.length === expected.length && timingSafeEqual(presented, expected);
}

function sendJson(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

/** One browser tab = one socket = (after `join`) one participant in one room. */
function handleSocket(
  rooms: RoomService,
  settings: SettingsStore,
  demoAvailable: boolean,
  socket: WebSocket,
) {
  let participant: Participant | null = null;
  let unsubscribe: (() => void) | null = null;
  let unsubscribeKept: (() => void) | null = null;
  let unsubscribeSettings: (() => void) | null = null;
  let keptNow = false;
  const demoOn = () => demoAvailable && settings.get().demoAgent;
  const expiry = (keepForever: boolean): RoomExpiry => ({
    expiryDays: settings.get().roomExpiryDays,
    keepForever,
  });
  // Handle this socket's events strictly in order, so a `send` that arrives right behind
  // its `join` waits for the join to finish instead of being rejected as "not joined".
  let queue: Promise<void> = Promise.resolve();

  const send = (event: ServerEvent) => {
    if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(event));
  };

  socket.on("message", (raw) => {
    queue = queue.then(async () => {
      try {
        await handleEvent(parseClientEvent(raw.toString()));
      } catch (err) {
        if (err instanceof RoomError) return send({ type: "error", error: err.message });
        console.error("WebSocket handler failed:", err);
        send({ type: "error", error: "Something went wrong on the server." });
      }
    });
  });

  socket.on("close", () => {
    unsubscribe?.();
    unsubscribeKept?.();
    unsubscribeSettings?.();
  });

  async function handleEvent(event: ClientEvent) {
    switch (event.type) {
      case "join": {
        if (participant) throw new RoomError("You have already joined a room.");
        // Resume the same person if the page says who it was (ADR-0008); otherwise a new
        // participant. A resumed id must belong to a human in *this* room.
        const resumed = event.participantId ? await rooms.resumeHuman(event.roomId, event.participantId) : null;
        const joined = resumed ?? (await rooms.addParticipant(event.roomId, "human", event.displayName));
        // Subscribe *before* reading history, buffering live messages until history is
        // sent — otherwise a message posted between the two steps would be lost.
        const buffered: ChatMessage[] = [];
        let live = false;
        unsubscribe = rooms.onMessage(joined.roomId, (message) => {
          if (live) send({ type: "message", message });
          else buffered.push(message);
        });
        unsubscribeKept = rooms.onKeptChanged(joined.roomId, (keep) => {
          keptNow = keep;
          if (live) send({ type: "expiry", expiry: expiry(keep) });
        });
        // Owner changes reach open rooms live: the demo switch (the "resting" note) and the
        // expiry setting (the header label). Before this, the page checked once on load and
        // went stale (regression test in App.test.tsx).
        unsubscribeSettings = settings.onChange(() => {
          if (!live) return;
          send({ type: "status", demoAgent: demoOn() });
          send({ type: "expiry", expiry: expiry(keptNow) });
        });
        const history = await rooms.history(joined.roomId);
        keptNow = await rooms.isKept(joined.roomId);
        participant = joined;
        send({
          type: "joined",
          participant: joined,
          history,
          expiry: expiry(keptNow),
          demoAgent: demoOn(),
        });
        const seen = new Set(history.map((m) => m.id));
        for (const message of buffered) {
          if (!seen.has(message.id)) send({ type: "message", message });
        }
        live = true;
        return;
      }
      case "send": {
        if (!participant) throw new RoomError("Join a room before sending messages.");
        await rooms.postMessage(participant, event.body, event.attachment);
        return;
      }
      case "setKeep": {
        // Anyone in the room may keep it (ADR-0010 QST-EXPIRY-WHO = B).
        if (!participant) throw new RoomError("Join a room first.");
        await rooms.setKept(participant.roomId, event.keep);
        return;
      }
    }
  }
}

/** Validate untrusted JSON from the browser into a ClientEvent. */
function parseClientEvent(text: string): ClientEvent {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new RoomError("Malformed message.");
  }
  const e = data as Record<string, unknown> | null;
  if (e?.type === "join" && typeof e.roomId === "string" && typeof e.displayName === "string") {
    const pid = e.participantId;
    // Participant ids are UUIDs; anything else is ignored (treated as a fresh join).
    const participantId =
      typeof pid === "string" && /^[0-9a-f-]{36}$/i.test(pid) ? pid : undefined;
    return { type: "join", roomId: e.roomId, displayName: e.displayName, participantId };
  }
  if (e?.type === "send" && typeof e.body === "string") {
    const a = e.attachment as { name?: unknown; text?: unknown } | undefined;
    if (a === undefined) return { type: "send", body: e.body };
    if (typeof a?.name === "string" && typeof a?.text === "string") {
      return { type: "send", body: e.body, attachment: { name: a.name, text: a.text } };
    }
  }
  if (e?.type === "setKeep" && typeof e.keep === "boolean") {
    return { type: "setKeep", keep: e.keep };
  }
  throw new RoomError("Unknown or malformed message.");
}
