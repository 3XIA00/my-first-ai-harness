// 2026-11-30 — Measure actual storage per room/message (read-only), to estimate how many rooms
// Neon's free plan can hold.
//
// Context: 3XIA00 asked "approximately how many rooms would the neon free plan support?".
// Reports the real on-disk size of each table (data + indexes + TOAST), divided by its row
// count, on the given branch. Prints sizes and counts only: no ids, names, or text.
//
// Usage: npx tsx scripts/ephemeral/2026-11-30-storage-per-room.ts DEV_BRANCH
//
// OUTCOME (2026-11-30, live DB = DATABASE_URL): rooms 3 (row ≈55 B), participants 13 (≈111 B),
// messages 60 (≈248 B, avg 142 chars); whole DB 7.7 MiB, almost all Postgres's own catalogs.
// Table totals (32-80 KiB) are page-granularity minimums (8 KiB pages), useless per row.
// Per-row estimate incl. tuple header + index entries + ~30% slack: message ≈ 0.45 KB,
// participant ≈ 0.25 KB, room ≈ 0.15 KB → a typical room (≈20 messages, 4 participants)
// ≈ 10 KB. Neon Free = 1 GB/project (neon.com/pricing, 2026-11-04) → on the order of
// 100,000 typical rooms, or ≈4,000 rooms of 500 messages. Storage is not the constraint;
// the 100 CU-hours/month compute budget is the one to watch (see ADR-0010 cleanup cadence).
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
  for (const table of ["rooms", "participants", "messages"]) {
    const { rows } = await pool.query<{ rows: number; total: string; heap: string; avg_row: number | null }>(
      `SELECT (SELECT count(*)::int FROM ${table}) AS rows,
              pg_total_relation_size('${table}') AS total,
              pg_relation_size('${table}') AS heap,
              (SELECT avg(pg_column_size(t.*))::int FROM ${table} t) AS avg_row`,
    );
    const r = rows[0]!;
    console.log(
      `${table.padEnd(13)} rows=${String(r.rows).padStart(5)}  on-disk total=${(Number(r.total) / 1024).toFixed(0)} KiB` +
        `  avg row payload=${r.avg_row ?? "-"} B`,
    );
  }
  const { rows: m } = await pool.query<{ avg_len: number | null }>(
    "SELECT avg(length(body))::int AS avg_len FROM messages",
  );
  console.log(`average message length: ${m[0]?.avg_len ?? "-"} characters`);
  const { rows: db } = await pool.query<{ size: string }>("SELECT pg_database_size(current_database()) AS size");
  console.log(`whole database on this branch: ${(Number(db[0]!.size) / 1024 / 1024).toFixed(1)} MiB`);
} finally {
  await pool.end();
}
