// The chat page. Two screens, chosen by the URL's hash (ADR-0007: GitHub Pages can only serve
// files, so a path like /r/<id> would 404 on reload; everything after # stays in the browser):
//   #/          → "Create a room" (you get a link to share)
//   #/r/<id>    → pick a name, then chat in that room
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import {
  ATTACHMENT_EXTENSIONS,
  type Attachment,
  type ChatMessage,
  type ClientEvent,
  type CreateRoomResponse,
  MAX_ATTACHMENT_LENGTH,
  MAX_MESSAGE_LENGTH,
  type Participant,
  type RoomExpiry,
  type ServerEvent,
} from "../shared/protocol.ts";
import { Admin } from "./Admin.tsx";
import {
  identityNamed,
  loadIdentities,
  loadLastName,
  otherName,
  resumeButtons,
  saveIdentity,
  type RememberedIdentity,
} from "./identity.ts";
import { apiUrl, WAKING_HINT, WAKING_HINT_AFTER_MS, webSocketUrl } from "./config.ts";

export function roomIdFromHash(hash: string): string | undefined {
  return /^#\/r\/([A-Za-z0-9_-]+)$/.exec(hash)?.[1];
}

export function App() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const onChange = () => setHash(location.hash);
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  if (hash === "#/admin") return <Admin />;
  const roomId = roomIdFromHash(hash);
  return roomId ? <Room key={roomId} roomId={roomId} /> : <Home />;
}

/** Shows the "waking up the server" hint if `busy` lasts longer than a few seconds. */
function useWakingHint(busy: boolean): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!busy) {
      setSlow(false);
      return;
    }
    const timer = setTimeout(() => setSlow(true), WAKING_HINT_AFTER_MS);
    return () => clearTimeout(timer);
  }, [busy]);
  return slow;
}

function Home() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const slow = useWakingHint(busy);

  // Nudge the free server awake as soon as someone opens the page, so it's likely up by the
  // time they click (ADR-0007).
  useEffect(() => {
    fetch(apiUrl("/api/health")).catch(() => {});
  }, []);

  async function createRoom() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(apiUrl("/api/rooms"), { method: "POST" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const { roomId } = (await res.json()) as CreateRoomResponse;
      location.hash = `/r/${roomId}`;
    } catch (err) {
      setError(`Couldn't create a room (${String(err)}). Is the server running?`);
      setBusy(false);
    }
  }

  return (
    <main className="card">
      <h1>Agent Rooms</h1>
      <p>Create a room, then share its link. Anyone with the link can join.</p>
      <button onClick={createRoom} disabled={busy}>
        {busy ? "Creating…" : "Create a room"}
      </button>
      {busy && slow && <p className="status">{WAKING_HINT}</p>}
      {error && <p className="error">{error}</p>}
    </main>
  );
}

interface JoinAs {
  displayName: string;
  /** Resume this earlier identity (ADR-0008), or undefined for a new participant. */
  participantId?: string;
}

function Room({ roomId }: { roomId: string }) {
  const [joinAs, setJoinAs] = useState<JoinAs | null>(null);
  if (!joinAs) {
    return (
      <NamePrompt
        identities={loadIdentities(roomId)}
        onContinue={(id) => setJoinAs({ displayName: id.displayName, participantId: id.participantId })}
        onSubmit={(name) => setJoinAs({ displayName: name })}
      />
    );
  }
  return <Chat roomId={roomId} displayName={joinAs.displayName} resumeId={joinAs.participantId} />;
}

/**
 * Pick a name. One "Continue as …" button per name this browser can offer, then the name box
 * for anything else (ADR-0008):
 *   - each name this browser had in this room (the newest few): resumes that participant
 *     (QST-RESUME-SCOPE = B, QST-ROOM-IDENTITIES = B);
 *   - the last name you used anywhere, if not one of those: joins as a new participant under
 *     it (QST-NAME-PREFILL, as 3XIA00 refined it on 2026-12-04).
 * Typing a name this browser had in the room also resumes it, even one without a button.
 * The box always starts empty, so a different person on the same computer can type their own.
 */
function NamePrompt(props: {
  identities: RememberedIdentity[];
  onContinue: (identity: RememberedIdentity) => void;
  onSubmit: (name: string) => void;
}) {
  const { identities, onContinue, onSubmit } = props;
  const [lastName] = useState(() => otherName(identities, loadLastName()));
  const [name, setName] = useState("");
  function submit(e: FormEvent) {
    e.preventDefault();
    const typed = name.trim();
    if (!typed) return;
    const earlier = identityNamed(identities, typed);
    if (earlier) onContinue(earlier);
    else onSubmit(typed);
  }
  const buttons = resumeButtons(identities);
  const offers = buttons.length > 0 || Boolean(lastName);
  return (
    <main className="card">
      <h1>Join the room</h1>
      {buttons.map((identity) => (
        <button key={identity.participantId} className="continue" onClick={() => onContinue(identity)}>
          Continue as {identity.displayName}
        </button>
      ))}
      {lastName && (
        <button className="continue" onClick={() => onSubmit(lastName)}>
          Continue as {lastName}
        </button>
      )}
      {offers && <p className="status">or join with a new name:</p>}
      <form onSubmit={submit} className="row">
        {/* A chat display name, not a legal name: with no hint, Chrome offered the visitor's
            saved name and credit cards here (3XIA00, 2026-12-03). The page offers the last
            name used itself (QST-NAME-PREFILL), so browser autofill adds nothing. */}
        <input
          name="displayName"
          autoComplete="off"
          autoFocus={!offers}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Your name"
          maxLength={40}
        />
        <button type="submit" disabled={!name.trim()}>
          Join
        </button>
      </form>
    </main>
  );
}

/**
 * The attach button's paperclip (ADR-0013). Drawn here rather than the 📎 emoji: Windows draws
 * that emoji as Clippy, the old Office assistant with eyes (3XIA00, 2026-12-11), and every
 * system draws it differently. Uses the text color, so it follows light and dark mode.
 */
function PaperclipIcon() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M10.5 16V7a2 2 0 0 1 4 0v10a3.5 3.5 0 0 1-7 0V5.5a4.5 4.5 0 0 1 9 0V13" />
    </svg>
  );
}

/**
 * Top-right expiry label (ADR-0010 QST-EXPIRY-WHO = B): shows the site-wide setting; anyone in
 * the room can click it to keep the room forever, and click again to undo.
 */
function ExpiryLabel({ expiry, onToggle }: { expiry: RoomExpiry; onToggle: (keep: boolean) => void }) {
  if (expiry.expiryDays === null) return <span className="expiry">Never expires</span>;
  if (expiry.keepForever) {
    return (
      <button className="link expiry" onClick={() => onToggle(false)} title="Click to let this room expire again">
        Never expires
      </button>
    );
  }
  return (
    <button
      className="link expiry"
      onClick={() => onToggle(true)}
      title={`Rooms are deleted after ${expiry.expiryDays} days without messages. Click to keep this room forever.`}
    >
      Expires in {expiry.expiryDays} days if idle
    </button>
  );
}

const RETRY_MAX_MS = 30_000;

function Chat({ roomId, displayName, resumeId }: { roomId: string; displayName: string; resumeId?: string }) {
  const [me, setMe] = useState<Participant | null>(null);
  const [connected, setConnected] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [status, setStatus] = useState("Connecting…");
  const [draft, setDraft] = useState("");
  const socketRef = useRef<WebSocket | null>(null);
  const bottomRef = useRef<HTMLLIElement | null>(null);
  const slow = useWakingHint(!connected && (status === "Connecting…" || status === "Reconnecting…"));
  // Whether the demo agent is answering (ADR-0009). It arrives with `joined` and is updated
  // live by `status` events when the owner flips the switch. A one-time fetch on load used to
  // go stale (regression test in App.test.tsx).
  const [demoOn, setDemoOn] = useState<boolean | null>(null);
  const [expiry, setExpiry] = useState<RoomExpiry | null>(null);

  // The live connection (ADR-0008). If it drops (server restart or sleep, frozen background
  // tab, laptop sleep, network change), reconnect on our own with backoff, and right away
  // when the tab becomes visible or the network comes back, resuming as the same participant.
  // The `joined` reply carries the room's recent history, so missed messages appear.
  useEffect(() => {
    let disposed = false;
    let socket: WebSocket | null = null;
    let participantId = resumeId;
    let attempt = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    const connect = () => {
      if (disposed) return;
      const s = new WebSocket(webSocketUrl());
      socket = s;
      socketRef.current = s;
      s.onopen = () => {
        // Cleanup ran while we were still connecting (React StrictMode does this on purpose in
        // development): close now that it's legal, without joining as a ghost participant.
        if (disposed) return s.close();
        const join: ClientEvent = { type: "join", roomId, displayName, ...(participantId ? { participantId } : {}) };
        s.send(JSON.stringify(join));
      };
      s.onmessage = (e) => {
        if (disposed || socket !== s) return;
        handle(JSON.parse(e.data as string) as ServerEvent);
      };
      s.onclose = () => {
        // A socket we threw away must not touch state or trigger a reconnect.
        if (disposed || socket !== s) return;
        setConnected(false);
        setStatus("Reconnecting…");
        const delay = Math.min(1_000 * 2 ** attempt, RETRY_MAX_MS);
        attempt++;
        retryTimer = setTimeout(connect, delay);
      };
    };

    const reconnectNow = () => {
      if (disposed || !socket || socket.readyState !== WebSocket.CLOSED) return;
      clearTimeout(retryTimer);
      connect();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") reconnectNow();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", reconnectNow);

    const handle = (event: ServerEvent) => {
      switch (event.type) {
        case "joined":
          attempt = 0;
          participantId = event.participant.id;
          saveIdentity(roomId, { participantId: event.participant.id, displayName: event.participant.displayName });
          setMe(event.participant);
          setMessages(event.history); // replaces the list: anything missed while away appears
          setExpiry(event.expiry);
          setDemoOn(event.demoAgent);
          setConnected(true);
          setStatus("");
          break;
        case "status":
          setDemoOn(event.demoAgent);
          break;
        case "message":
          setMessages((prev) => [...prev, event.message]);
          break;
        case "expiry":
          setExpiry(event.expiry);
          break;
        case "error":
          setStatus(event.error);
          break;
      }
    };

    connect();
    return () => {
      disposed = true;
      clearTimeout(retryTimer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", reconnectNow);
      // Closing a still-connecting socket is an error in browsers ("WebSocket is closed before
      // the connection is established"); onopen closes it instead once it connects.
      if (socket && socket.readyState !== WebSocket.CONNECTING) socket.close();
    };
  }, [roomId, displayName, resumeId]);

  // Braces matter: an effect's return value is its cleanup. Without them this returned
  // scrollIntoView's result, which in current Chrome is a Promise, and React crashed calling
  // it on unmount ("destroy is not a function"): the M1 blank page.
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  // A .txt or .md file to send with the next message (ADR-0013 QST-LONG-INPUT = B).
  const [attachment, setAttachment] = useState<Attachment | null>(null);
  const [fileError, setFileError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const tooLong = draft.trim().length > MAX_MESSAGE_LENGTH;
  const canSend = connected && (Boolean(draft.trim()) || attachment !== null) && !tooLong;

  function send() {
    const body = draft.trim();
    if (!canSend || !socketRef.current) return;
    const event: ClientEvent = attachment ? { type: "send", body, attachment } : { type: "send", body };
    socketRef.current.send(JSON.stringify(event));
    setDraft("");
    setAttachment(null);
  }

  function attach(a: Attachment) {
    if (!a.text.trim()) return setFileError(`${a.name} is empty.`);
    if (a.text.length > MAX_ATTACHMENT_LENGTH) {
      return setFileError(
        `${a.name} has ${a.text.length.toLocaleString()} characters; files can have at most ${MAX_ATTACHMENT_LENGTH.toLocaleString()}.`,
      );
    }
    setFileError("");
    setAttachment(a);
  }

  async function onFileChosen(file: File | undefined) {
    if (fileRef.current) fileRef.current.value = ""; // choosing the same file again still fires
    if (!file) return;
    if (!ATTACHMENT_EXTENSIONS.some((ext) => file.name.toLowerCase().endsWith(ext))) {
      return setFileError("Only .txt and .md files can be attached.");
    }
    attach({ name: file.name, text: await file.text() });
  }

  // Too long to type in one message: one click turns the text into an attached file instead.
  function draftToFile() {
    attach({ name: "pasted-text.txt", text: draft.trim() });
    if (draft.trim().length <= MAX_ATTACHMENT_LENGTH) setDraft("");
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    send();
  }

  // Enter sends; Shift+Enter starts a new line (ADR-0013). Not while an input method is still
  // composing (Chinese, Japanese…): there, Enter confirms the characters being typed.
  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  }

  // Grow with the text, up to a limit (CSS max-height), then scroll.
  const draftRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const box = draftRef.current;
    if (!box) return;
    box.style.height = "auto";
    box.style.height = `${box.scrollHeight}px`;
  }, [draft]);

  return (
    <main className="chat">
      <header>
        <strong>Room</strong>
        <span className="header-actions">
          {expiry && (
            <ExpiryLabel
              expiry={expiry}
              onToggle={(keep) =>
                socketRef.current?.send(JSON.stringify({ type: "setKeep", keep } satisfies ClientEvent))
              }
            />
          )}
          <button
            className="link"
            onClick={() => navigator.clipboard?.writeText(location.href)}
            title="Copy this room's link"
          >
            Copy invite link
          </button>
        </span>
      </header>
      {demoOn === false && (
        <p className="status notice">
          The demo agent is resting right now, so only people (and any agent connected by its owner) will
          reply here.
        </p>
      )}
      <ol className="messages">
        {messages.map((m) => (
          <li key={m.id} className={m.participantId === me?.id ? "mine" : m.kind}>
            <span className="who">
              {m.displayName}
              {m.kind === "agent" && " 🤖"}
            </span>
            {m.body && <span className="body">{m.body}</span>}
            {m.attachment && (
              <details className="attachment">
                <summary>
                  📄 {m.attachment.name} · {m.attachment.text.length.toLocaleString()} characters
                </summary>
                <pre>{m.attachment.text}</pre>
              </details>
            )}
          </li>
        ))}
        {/* Scroll anchor. An <li>, not a <div>: an <ol> may only contain <li> elements. */}
        <li ref={bottomRef} className="anchor" aria-hidden="true" />
      </ol>
      {status && <p className="status">{slow ? WAKING_HINT : status}</p>}
      {tooLong && (
        <p className="status error">
          {draft.trim().length.toLocaleString()} / {MAX_MESSAGE_LENGTH.toLocaleString()} characters.{" "}
          <button type="button" className="link" onClick={draftToFile}>
            Send it as a file instead
          </button>
        </p>
      )}
      {fileError && <p className="status error">{fileError}</p>}
      {attachment && (
        <p className="status attached">
          📄 {attachment.name} · {attachment.text.length.toLocaleString()} characters{" "}
          <button type="button" className="link" onClick={() => setAttachment(null)} aria-label="Remove the attached file">
            ✕
          </button>
        </p>
      )}
      <form onSubmit={submit} className="row composer">
        <input
          ref={fileRef}
          type="file"
          accept=".txt,.md,text/plain,text/markdown"
          hidden
          onChange={(e) => void onFileChosen(e.target.files?.[0])}
        />
        <button
          type="button"
          className="attach"
          onClick={() => fileRef.current?.click()}
          disabled={!connected}
          title="Attach a .txt or .md file"
          aria-label="Attach a .txt or .md file"
        >
          <PaperclipIcon />
        </button>
        {/* Tell browsers this is chat text: with no hint, Chrome guessed it was a card field
            and offered saved credit cards (3XIA00, 2026-12-03). A multi-line box, so pasted
            text keeps its line breaks (ADR-0013). */}
        <textarea
          ref={draftRef}
          name="message"
          autoComplete="off"
          rows={1}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={connected ? (attachment ? "Add a message (optional)" : "Write a message") : me ? "Reconnecting…" : "Joining…"}
          disabled={!connected}
        />
        <button type="submit" disabled={!canSend}>
          Send
        </button>
      </form>
    </main>
  );
}
