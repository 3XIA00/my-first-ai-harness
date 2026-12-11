// Room server schema (ADR-0004 "Data model"). Applied by migrate() in db.ts — by
// `npm run db:migrate`, on server start, and before tests.
//
// Kept as a TypeScript string rather than a .sql file read from disk: reading a file
// relative to `import.meta.url` breaks under the jsdom test environment (its URL is not a
// file: URL), and a string also travels with the code wherever it runs (M4 deploy).
// Idempotent on purpose: every statement is IF NOT EXISTS.
export const SCHEMA_SQL = /* sql */ `
CREATE TABLE IF NOT EXISTS rooms (
  id          text PRIMARY KEY,                        -- 128-bit random token; the room's link
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Humans and agents alike are participants (ADR-0003 Consequences).
CREATE TABLE IF NOT EXISTS participants (
  id            text PRIMARY KEY,
  room_id       text NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  kind          text NOT NULL CHECK (kind IN ('human', 'agent')),
  display_name  text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS messages (
  id              bigserial PRIMARY KEY,
  room_id         text NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  participant_id  text NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  body            text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS messages_room_id_id ON messages (room_id, id);

-- M2 (ADR-0005): an agent leaves a room to join another (one room at a time in phase 1).
-- NULL = still in the room. Kept in the database so a server restart doesn't forget it.
ALTER TABLE participants ADD COLUMN IF NOT EXISTS left_at timestamptz;

-- ADR-0010: a room whose people chose "never expires" is skipped by the expiry cleanup.
ALTER TABLE rooms ADD COLUMN IF NOT EXISTS keep_forever boolean NOT NULL DEFAULT false;

-- ADR-0013: a .txt or .md file sent with a message (both NULL when there's none).
ALTER TABLE messages ADD COLUMN IF NOT EXISTS attachment_name text;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS attachment_text text;

-- ADR-0013: the room's running summary of messages the agent no longer reads in full, and
-- the newest message id folded into it.
ALTER TABLE rooms ADD COLUMN IF NOT EXISTS summary text;
ALTER TABLE rooms ADD COLUMN IF NOT EXISTS summary_through bigint;

-- ADR-0009: owner switches (demo agent on/off, leave when a real agent joins). Stored here so
-- a flip is instant and survives restarts.
CREATE TABLE IF NOT EXISTS settings (
  key         text PRIMARY KEY,
  value       jsonb NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
`;
