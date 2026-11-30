// The owner's switch page at #/admin (ADR-0009 QST-DEMO-SWITCH = B).
// The admin password (ADMIN_TOKEN) is remembered in this browser only; the server checks it on
// every request, so without it the page can read and change nothing.
import { useEffect, useState, type FormEvent } from "react";
import type { AdminSettingsResponse, CleanupResponse } from "../shared/protocol.ts";
import { apiUrl } from "./config.ts";

const TOKEN_KEY = "agentRooms.adminToken";

function loadToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) ?? "";
  } catch {
    return "";
  }
}

function saveToken(token: string) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // Private windows may block storage; the page still works for this visit.
  }
}

export function Admin() {
  const [token, setToken] = useState(loadToken);
  const [settings, setSettings] = useState<AdminSettingsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function call(method: "GET" | "POST", patch?: Partial<AdminSettingsResponse>) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(apiUrl("/api/admin/settings"), {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(patch ? { "Content-Type": "application/json" } : {}),
        },
        body: patch ? JSON.stringify(patch) : undefined,
      });
      const body = (await res.json()) as AdminSettingsResponse & { error?: string };
      if (res.status === 401) {
        saveToken("");
        setToken("");
        setSettings(null);
        throw new Error("Wrong admin password.");
      }
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      setSettings(body);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const [cleanupResult, setCleanupResult] = useState<string | null>(null);

  async function cleanUpNow() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(apiUrl("/api/admin/cleanup"), {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      const body = (await res.json()) as CleanupResponse & { error?: string };
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      setCleanupResult(`Deleted ${body.deleted} expired room${body.deleted === 1 ? "" : "s"}.`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
    await call("GET"); // refresh the room count
  }

  useEffect(() => {
    if (token) void call("GET");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load once per password
  }, [token]);

  if (!token) return <PasswordPrompt onSubmit={(t) => (saveToken(t), setToken(t))} error={error} />;

  return (
    <main className="card admin">
      <h1>Owner switches</h1>
      {!settings && !error && <p className="status">Loading…</p>}
      {settings && (
        <>
          {!settings.demoAvailable && (
            <p className="error">The server has no demo agent configured (set OPENROUTER_KEY on Render).</p>
          )}
          <Switch
            label="Demo agent"
            hint="Answers visitors in rooms without a real agent. Off = no model cost."
            on={settings.demoAgent}
            disabled={busy || !settings.demoAvailable}
            onToggle={() => call("POST", { demoAgent: !settings.demoAgent })}
          />
          <Switch
            label="Leave rooms when a real agent joins"
            hint="Prevents two agents answering each other in one room."
            on={settings.leaveOnRealAgent}
            disabled={busy}
            onToggle={() => call("POST", { leaveOnRealAgent: !settings.leaveOnRealAgent })}
          />
          <p className="status">
            Demo replies today: {settings.repliesToday} / {settings.perDay} · per room: up to{" "}
            {settings.perRoomPerHour} an hour
          </p>
          <div className="switch-row">
            <div>
              <strong>Delete rooms after</strong>
              <div className="hint">
                Days without messages (ADR-0010). Rooms marked "never expires" are kept. Rooms now:{" "}
                {settings.roomCount}
              </div>
            </div>
            <select
              aria-label="Delete rooms after"
              value={settings.roomExpiryDays ?? "never"}
              disabled={busy}
              onChange={(e) =>
                call("POST", { roomExpiryDays: e.target.value === "never" ? null : Number(e.target.value) })
              }
            >
              <option value="never">Never</option>
              {[1, 7, 30, 90].map((d) => (
                <option key={d} value={d}>
                  {d} {d === 1 ? "day" : "days"}
                </option>
              ))}
            </select>
          </div>
          <div className="switch-row">
            <div>
              <strong>Clean up now</strong>
              <div className="hint">{cleanupResult ?? "Runs daily on its own; this runs it right away."}</div>
            </div>
            <button disabled={busy || settings.roomExpiryDays === null} onClick={cleanUpNow}>
              Clean up now
            </button>
          </div>
        </>
      )}
      {error && <p className="error">{error}</p>}
      <p>
        <button className="link" onClick={() => (saveToken(""), setToken(""), setSettings(null))}>
          Forget password on this browser
        </button>
      </p>
    </main>
  );
}

function PasswordPrompt({ onSubmit, error }: { onSubmit: (token: string) => void; error: string | null }) {
  const [value, setValue] = useState("");
  function submit(e: FormEvent) {
    e.preventDefault();
    if (value.trim()) onSubmit(value.trim());
  }
  return (
    <main className="card">
      <h1>Owner switches</h1>
      <form onSubmit={submit} className="row">
        <input
          type="password"
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="Admin password"
          aria-label="Admin password"
        />
        <button type="submit" disabled={!value.trim()}>
          Unlock
        </button>
      </form>
      {error && <p className="error">{error}</p>}
    </main>
  );
}

function Switch(props: { label: string; hint: string; on: boolean; disabled: boolean; onToggle: () => void }) {
  return (
    <div className="switch-row">
      <div>
        <strong>{props.label}</strong>: {props.on ? "ON" : "OFF"}
        <div className="hint">{props.hint}</div>
      </div>
      <button onClick={props.onToggle} disabled={props.disabled}>
        Turn {props.on ? "off" : "on"}
      </button>
    </div>
  );
}
