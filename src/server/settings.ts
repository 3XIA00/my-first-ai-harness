// The owner's settings (ADR-0009 switches, ADR-0010 room expiry), stored in Postgres so a
// change is instant and survives restarts. Read once at startup and cached; every update
// writes through.
import type pg from "pg";

export interface OwnerSettings {
  /** Is the demo agent answering? Default off: a fresh deploy never spends money by surprise. */
  demoAgent: boolean;
  /** Does the demo agent leave a room when a real (MCP) agent joins it? Default on. */
  leaveOnRealAgent: boolean;
  /** Delete rooms after this many days without messages; null = never (ADR-0010). */
  roomExpiryDays: number | null;
}

export const DEFAULT_SETTINGS: OwnerSettings = {
  demoAgent: false,
  leaveOnRealAgent: true,
  roomExpiryDays: 30, // ADR-0010 QST-EXPIRY-DEFAULT = B
};

export class SettingsStore {
  readonly #pool: pg.Pool;
  readonly #key: string;
  #current: OwnerSettings = { ...DEFAULT_SETTINGS };
  readonly #listeners = new Set<(s: OwnerSettings) => void>();

  /** Be told whenever the owner changes a setting (e.g. to update open rooms live). */
  onChange(listener: (s: OwnerSettings) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** `scope` separates independent servers sharing one database (tests use their own). */
  constructor(pool: pg.Pool, scope = "default") {
    this.#pool = pool;
    // The key keeps its ADR-0009 name so settings saved before ADR-0010 still load.
    this.#key = `${scope}:demo`;
  }

  async load(): Promise<OwnerSettings> {
    const { rows } = await this.#pool.query<{ value: Partial<OwnerSettings> }>(
      "SELECT value FROM settings WHERE key = $1",
      [this.#key],
    );
    this.#current = { ...DEFAULT_SETTINGS, ...(rows[0]?.value ?? {}) };
    return this.get();
  }

  get(): OwnerSettings {
    return { ...this.#current };
  }

  async update(patch: Partial<OwnerSettings>): Promise<OwnerSettings> {
    const next = { ...this.#current, ...patch };
    await this.#pool.query(
      `INSERT INTO settings (key, value) VALUES ($1, $2)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [this.#key, JSON.stringify(next)],
    );
    this.#current = next;
    for (const listener of this.#listeners) listener(this.get());
    return this.get();
  }
}
