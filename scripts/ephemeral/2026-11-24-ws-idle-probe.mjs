// 2026-11-24 — WebSocket idle probe (diagnosing "page shows Disconnected after sitting idle").
//
// Context: after M4 (page on GitHub Pages, server on Render's free tier), 3XIA00 saw open chat
// pages drop to "Disconnected. Reload the page to rejoin." after a while with no typing. On
// localhost (M1) this never happened. Hypothesis: something between the browser and the
// server (Render's proxy/load balancer) closes WebSockets that carry no traffic for N minutes.
//
// What it does: opens one WebSocket to the room server, sends NOTHING, and logs the time and
// close code when the connection ends (or reports it survived the whole window).
//
// Usage: node scripts/ephemeral/2026-11-24-ws-idle-probe.mjs <wss://host/ws> [maxMinutes=20]
//
// OUTCOME (2026-11-24, run against wss://my-first-ai-harness.onrender.com/ws, agent online):
//   [0.01 min] open; now idle (sending nothing)
//   [20.00 min] still open after 20 min of silence
// → Hypothesis FALSIFIED: Render does not cut idle WebSockets within 20 minutes, so a
//   heartbeat would not have fixed the report. Remaining causes are server restarts/sleep and
//   browser-side drops (background-tab freezing, laptop sleep, network change), which a node
//   probe can't reproduce. Decision: automatic reconnect + resume in the page (ADR-0008).
import WebSocket from "ws";

const url = process.argv[2];
const maxMinutes = Number(process.argv[3] ?? 20);
if (!url) {
  console.error("usage: node 2026-11-24-ws-idle-probe.mjs <wss://host/ws> [maxMinutes]");
  process.exit(1);
}

const started = Date.now();
const elapsed = () => `${((Date.now() - started) / 60_000).toFixed(2)} min`;
const socket = new WebSocket(url);

socket.on("open", () => console.log(`[${elapsed()}] open; now idle (sending nothing)`));
socket.on("ping", () => console.log(`[${elapsed()}] server sent a WebSocket ping`));
socket.on("error", (err) => console.log(`[${elapsed()}] error: ${err.message}`));
socket.on("close", (code, reason) => {
  console.log(`[${elapsed()}] CLOSED code=${code} reason=${reason.toString() || "(none)"}`);
  process.exit(0);
});

setTimeout(() => {
  console.log(`[${elapsed()}] still open after ${maxMinutes} min of silence: idle timeout is longer than that`);
  socket.close();
  process.exit(0);
}, maxMinutes * 60_000);
