// The owner's switches (ADR-0009), stored in Postgres so a flip is instant and survives
// restarts. Read once at startup and cached; every update writes through.
import type pg from "pg";

export interface DemoSettings {
  /** Is the demo agent answering? Default off: a fresh deploy never spends money by surprise. */
  demoAgent: boolean;
  /** Does the demo agent leave a room when a real (MCP) agent joins it? Default on. */
  leaveOnRealAgent: boolean;
}

export const DEFAULT_SETTINGS: DemoSettings = { demoAgent: false, leaveOnRealAgent: true };

export class SettingsStore {
  readonly #pool: pg.Pool;
  readonly #key: string;
  #current: DemoSettings = { ...DEFAULT_SETTINGS };

  /** `scope` separates independent servers sharing one database (tests use their own). */
  constructor(pool: pg.Pool, scope = "default") {
    this.#pool = pool;
    this.#key = `${scope}:demo`;
  }

  async load(): Promise<DemoSettings> {
    const { rows } = await this.#pool.query<{ value: Partial<DemoSettings> }>(
      "SELECT value FROM settings WHERE key = $1",
      [this.#key],
    );
    this.#current = { ...DEFAULT_SETTINGS, ...(rows[0]?.value ?? {}) };
    return this.get();
  }

  get(): DemoSettings {
    return { ...this.#current };
  }

  async update(patch: Partial<DemoSettings>): Promise<DemoSettings> {
    const next = { ...this.#current, ...patch };
    await this.#pool.query(
      `INSERT INTO settings (key, value) VALUES ($1, $2)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [this.#key, JSON.stringify(next)],
    );
    this.#current = next;
    return this.get();
  }
}
