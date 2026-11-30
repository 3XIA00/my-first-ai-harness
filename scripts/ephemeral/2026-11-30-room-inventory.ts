// 2026-11-30 — Room inventory (read-only), to inform ADR-0010 QST-EXPIRY-DEFAULT.
//
// Context: before choosing a default room-expiry setting, 3XIA00 asked where the rooms created
// so far actually are. The setting would apply retroactively, so we need to know how many
// rooms exist per database branch and how long each has been idle.
//
// Prints COUNTS ONLY: no room ids (which are the share links), no names, no message text.
// Reads the connection string from the named env var in .env; never prints it.
//
// Usage: npx tsx scripts/ephemeral/2026-11-30-room-inventory.ts DEV_BRANCH
//        npx tsx scripts/ephemeral/2026-11-30-room-inventory.ts DATABASE_URL
//
// OUTCOME (2026-11-30):
//   DEV_BRANCH:   6 rooms, all quiet 7-30 days (3 with messages, 11 messages): local testing leftovers
//   DATABASE_URL: 3 rooms (the live site): 1 active in the last day (5 messages),
//                 2 quiet 1-7 days (one with 55 messages, one empty)
// → No live room is older than 7 days, so no default value would delete anything on the first
//   cleanup today. Settings are per database: the live #/admin page governs main only.
//   Recorded in ADR-0010 QST-EXPIRY-DEFAULT.
import pg from "pg";
import { loadEnv } from "../../src/server/db.ts";

loadEnv();
const varName = process.argv[2] ?? "DEV_BRANCH";
const url = process.env[varName];
if (!url) {
  console.log(`${varName}: not set in .env`);
  process.exit(0);
}

const pool = new pg.Pool({ connectionString: url, max: 1 });
try {
  const { rows } = await pool.query<{
    bucket: string;
    rooms: number;
    with_messages: number;
    messages: number;
  }>(`
    WITH activity AS (
      SELECT r.id,
             r.created_at,
             count(m.id)::int AS messages,
             COALESCE(max(m.created_at), r.created_at) AS last_activity
      FROM rooms r LEFT JOIN messages m ON m.room_id = r.id
      GROUP BY r.id
    )
    SELECT CASE
             WHEN last_activity > now() - interval '1 day'  THEN '1: active in last day'
             WHEN last_activity > now() - interval '7 days' THEN '2: quiet 1-7 days'
             WHEN last_activity > now() - interval '30 days' THEN '3: quiet 7-30 days'
             ELSE '4: quiet 30+ days'
           END AS bucket,
           count(*)::int AS rooms,
           count(*) FILTER (WHERE messages > 0)::int AS with_messages,
           sum(messages)::int AS messages
    FROM activity GROUP BY 1 ORDER BY 1`);
  const total = rows.reduce((n, r) => n + r.rooms, 0);
  console.log(`${varName}: ${total} rooms`);
  for (const r of rows) {
    console.log(`  ${r.bucket.slice(3).padEnd(20)} ${String(r.rooms).padStart(4)} rooms (${r.with_messages} with messages, ${r.messages} messages)`);
  }
} finally {
  await pool.end();
}
