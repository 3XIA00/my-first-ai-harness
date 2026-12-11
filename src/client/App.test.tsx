// @vitest-environment jsdom
//
// End-to-end tests of the chat page: the real React app rendered in jsdom, talking over a real
// WebSocket to a real room server backed by the Neon dev branch (ADR-0004 QST-TEST-DB).
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import NodeWebSocket from "ws";
import type pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { CreateRoomResponse } from "../shared/protocol.ts";
import { createRoomServer, type RoomServer } from "../server/app.ts";
import { createPool, loadEnv, migrate } from "../server/db.ts";
import { App } from "./App.tsx";

declare const jsdom: { reconfigure(options: { url: string }): void };

const ADMIN = `admin-${randomUUID()}`;

let pool: pg.Pool;
let app: RoomServer;
let port: number;
const createdRooms: string[] = [];

beforeAll(async () => {
  // Two jsdom gaps, filled to behave like a real browser:
  // - jsdom doesn't implement scrolling. The stand-in returns a Promise *because current Chrome
  //   does*. An earlier no-op returning undefined encoded the very assumption that caused the
  //   M1 blank page, and so hid it (see Regression tests below).
  // - jsdom's own WebSocket breaks under Vitest ("The "event" argument must be an instance of
  //   Event"), so the page uses the `ws` client, which speaks the same browser-style API
  //   (onopen / onmessage with event.data / send / close) over a real socket.
  Element.prototype.scrollIntoView = function scrollIntoView() {
    return Promise.resolve();
  } as unknown as Element["scrollIntoView"];
  globalThis.WebSocket = NodeWebSocket as unknown as typeof WebSocket;
  // - The page calls fetch("/api/…") with a relative URL. A browser resolves that against the
  //   page's address; the Node fetch jsdom exposes throws instead, so the page's fetches
  //   silently failed in tests. Resolve relative URLs like a browser does.
  const nodeFetch = globalThis.fetch;
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
    nodeFetch(typeof input === "string" && input.startsWith("/") ? new URL(input, location.href).href : input, init)
  ) as typeof fetch;
  loadEnv();
  if (!process.env.DEV_BRANCH) {
    throw new Error("Tests need DEV_BRANCH (the Neon dev branch) in .env; refusing to use DATABASE_URL.");
  }
  pool = createPool(process.env.DEV_BRANCH);
  await migrate(pool);
  await startApp(0);
  port = (app.server.address() as AddressInfo).port;
});

// Own settings scope: the expiry label must show the default (30 days), whatever the local
// dev server's owner settings in this database are. A demo agent exists (off by default) so
// the "resting" note can be tested; its stand-in model keeps the GenerateReply contract.
const SERVER_OPTIONS = {
  settingsScope: `test-${randomUUID()}`,
  adminToken: ADMIN,
  demo: {
    name: `PageDemo-${randomUUID().slice(0, 8)}`,
    systemPrompt: "test",
    generateReply: async (_s: string, c: Array<{ content: string }>) => `echo: ${c.at(-1)!.content}`,
    log: () => {},
  },
};

/** Start (or, after a simulated restart, re-start) the room server on a port. */
async function startApp(onPort: number) {
  app = createRoomServer(pool, SERVER_OPTIONS);
  await app.ready;
  await new Promise<void>((resolve) => app.server.listen(onPort, resolve));
}

afterEach(() => cleanup());

afterAll(async () => {
  await app?.close();
  if (createdRooms.length) await pool.query("DELETE FROM rooms WHERE id = ANY($1)", [createdRooms]);
  await pool?.end();
});

async function openRoomPage(): Promise<string> {
  const res = await fetch(`http://localhost:${port}/api/rooms`, { method: "POST" });
  const { roomId } = (await res.json()) as CreateRoomResponse;
  createdRooms.push(roomId);
  // The page is "served" from the test server's origin, so its WebSocket finds /ws there.
  // Room links are hash routes (ADR-0007), exactly as GitHub Pages will serve them.
  jsdom.reconfigure({ url: `http://localhost:${port}/#/r/${roomId}` });
  return roomId;
}

describe("chat page", () => {
  it("shows the chat after a visitor enters a name and joins, and sends a message", async () => {
    await openRoomPage();
    // StrictMode exactly as main.tsx renders it: React mounts, unmounts, and remounts every
    // effect in development, so the page opens (and closes) an extra WebSocket.
    render(
      <StrictMode>
        <App />
      </StrictMode>,
    );

    fireEvent.change(screen.getByPlaceholderText("Your name"), { target: { value: "3XIA00" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Join" })));

    const composer = await screen.findByPlaceholderText("Write a message", {}, { timeout: 10_000 });
    expect(screen.getByText("Copy invite link")).toBeTruthy();

    fireEvent.change(composer, { target: { value: "hello room" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Send" })));
    expect(await screen.findByText("hello room", {}, { timeout: 10_000 })).toBeTruthy();
  });
});

describe("the message box (ADR-0013)", () => {
  async function joined() {
    localStorage.clear();
    const roomId = await openRoomPage();
    render(<App />);
    fireEvent.change(screen.getByPlaceholderText("Your name"), { target: { value: "Mina" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Join" })));
    const box = await screen.findByPlaceholderText("Write a message", {}, { timeout: 10_000 });
    return { roomId, box };
  }
  const stored = async (roomId: string) =>
    (await pool.query("SELECT body FROM messages WHERE room_id = $1 ORDER BY id", [roomId])).rows.map((r) => r.body);

  it("keeps the line breaks of pasted text, and Enter sends it", async () => {
    // The old one-line box dropped line breaks, so a pasted brief arrived as one long line.
    const { roomId, box } = await joined();
    fireEvent.change(box, { target: { value: "Agenda:\n1. budget\n2. dates" } });
    await act(async () => fireEvent.keyDown(box, { key: "Enter" }));
    await waitFor(async () => expect(await stored(roomId)).toEqual(["Agenda:\n1. budget\n2. dates"]), { timeout: 10_000 });
  });

  it("doesn't send on Shift+Enter, or on the Enter that confirms Chinese input", async () => {
    const { roomId, box } = await joined();
    fireEvent.change(box, { target: { value: "你好" } });
    await act(async () => fireEvent.keyDown(box, { key: "Enter", shiftKey: true }));
    await act(async () => fireEvent.keyDown(box, { key: "Enter", isComposing: true }));
    await new Promise((r) => setTimeout(r, 500));
    expect(await stored(roomId)).toEqual([]);
    expect((box as HTMLTextAreaElement).value).toBe("你好"); // still there to finish
  });

  it("over 4,000 characters, says so and doesn't let it be sent (the server would refuse it)", async () => {
    const { box } = await joined();
    fireEvent.change(box, { target: { value: "x".repeat(4_001) } });
    expect(screen.getByText(/4,001 \/ 4,000 characters/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
  });

  const attachments = async (roomId: string) =>
    (
      await pool.query("SELECT body, attachment_name, attachment_text FROM messages WHERE room_id = $1 ORDER BY id", [
        roomId,
      ])
    ).rows;

  it("attaches a .md file with the paperclip button and shows it in the chat, collapsed", async () => {
    const { roomId, box } = await joined();
    const text = `# Brief\n${"Long context for the agent. ".repeat(300)}`; // ~8,400 characters
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    await act(async () => {
      fireEvent.change(fileInput, { target: { files: [new File([text], "brief.md", { type: "text/markdown" })] } });
      await new Promise((r) => setTimeout(r, 50)); // file.text() is async
    });
    expect(screen.getByText(/brief\.md · 8,/)).toBeTruthy(); // the chip, before sending

    fireEvent.change(box, { target: { value: "can you read this?" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Send" })));
    await waitFor(async () => expect(await attachments(roomId)).toHaveLength(1), { timeout: 10_000 });
    expect(await attachments(roomId)).toEqual([{ body: "can you read this?", attachment_name: "brief.md", attachment_text: text }]);
    const shown = await screen.findByText(/📄 brief\.md/, { selector: "summary" }, { timeout: 10_000 });
    expect(shown.closest("details")?.open).toBe(false); // collapsed until clicked
  });

  it("refuses a file that isn't .txt or .md, before sending anything", async () => {
    await joined();
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    await act(async () => {
      fireEvent.change(fileInput, { target: { files: [new File(["%PDF"], "slides.pdf")] } });
    });
    expect(screen.getByText("Only .txt and .md files can be attached.")).toBeTruthy();
  });

  it("turns typed text over 4,000 characters into an attached file with one click", async () => {
    // The professor's case: pasting a long context that doesn't fit one message.
    const { roomId, box } = await joined();
    const pasted = "Context for Testie. ".repeat(300); // 6,000 characters
    fireEvent.change(box, { target: { value: pasted } });
    fireEvent.click(screen.getByRole("button", { name: "Send it as a file instead" }));
    expect((box as HTMLTextAreaElement).value).toBe("");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Send" })));
    await waitFor(async () => expect(await attachments(roomId)).toHaveLength(1), { timeout: 10_000 });
    expect((await attachments(roomId))[0]).toEqual({ body: "", attachment_name: "pasted-text.txt", attachment_text: pasted.trim() });
  });
});

describe("coming back to a room (ADR-0008)", () => {
  it("offers 'Continue as …' when this browser has been in the room before, and resumes that person", async () => {
    const roomId = await openRoomPage();
    const first = render(<App />);
    fireEvent.change(screen.getByPlaceholderText("Your name"), { target: { value: "Mina" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Join" })));
    const composer = await screen.findByPlaceholderText("Write a message", {}, { timeout: 10_000 });
    fireEvent.change(composer, { target: { value: "remember me" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Send" })));
    await screen.findByText("remember me", {}, { timeout: 10_000 });
    first.unmount(); // closed the tab

    render(<App />); // opened the link again later
    // Both choices are offered: continue as before, or a new name (someone else on this computer).
    expect(screen.getByPlaceholderText("Your name")).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Continue as Mina" })));
    // Same person: the old message is still "mine", and no second participant appeared.
    const old = await screen.findByText("remember me", {}, { timeout: 10_000 });
    expect(old.closest("li")?.className).toBe("mine");
    const { rows } = await pool.query("SELECT count(*)::int AS n FROM participants WHERE room_id = $1", [roomId]);
    expect(rows[0].n).toBe(1);
  });

  it("offers your last name as a button in a room you're new to, and both names where you used another (QST-NAME-PREFILL)", async () => {
    // 3XIA00's report: a friend joining a new room had to type his name again. 3XIA00's
    // layout (2026-12-04, with a screenshot): "Continue as <name>" buttons, and an empty box
    // for anything else.
    localStorage.clear(); // a browser that has never been in any room
    const continueButtons = () =>
      screen.queryAllByRole("button", { name: /^Continue as / }).map((b) => b.textContent);
    const nameBox = () => (screen.getByPlaceholderText("Your name") as HTMLInputElement).value;
    const joined = () => screen.findByPlaceholderText("Write a message", {}, { timeout: 10_000 });
    const people = async (roomId: string) =>
      (await pool.query("SELECT display_name FROM participants WHERE room_id = $1 ORDER BY created_at", [roomId])).rows.map(
        (r: { display_name: string }) => r.display_name,
      );

    // First room ever: nothing to offer, just the box.
    const roomA = await openRoomPage();
    let page = render(<App />);
    expect(continueButtons()).toEqual([]);
    fireEvent.change(screen.getByPlaceholderText("Your name"), { target: { value: "Mina" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Join" })));
    await joined();
    page.unmount();

    // A room she's new to (say, one she just created): one click as Mina, the box stays empty.
    const roomB = await openRoomPage();
    page = render(<App />);
    expect(continueButtons()).toEqual(["Continue as Mina"]);
    expect(nameBox()).toBe("");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Continue as Mina" })));
    await joined();
    page.unmount();
    expect(await people(roomB)).toEqual(["Mina"]);

    // Back in room B: the same name once, as the button that resumes her.
    jsdom.reconfigure({ url: `http://localhost:${port}/#/r/${roomB}` });
    page = render(<App />);
    expect(continueButtons()).toEqual(["Continue as Mina"]);
    fireEvent.change(screen.getByPlaceholderText("Your name"), { target: { value: "Mina L." } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Join" })));
    await joined();
    page.unmount();

    // Room A, where she was "Mina", while her last name is now "Mina L.": both buttons.
    jsdom.reconfigure({ url: `http://localhost:${port}/#/r/${roomA}` });
    render(<App />);
    expect(continueButtons()).toEqual(["Continue as Mina", "Continue as Mina L."]);
    expect(nameBox()).toBe("");
    // "Mina L." is new to room A: a new participant, while "Mina" there stays who she was.
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Continue as Mina L." })));
    await joined();
    expect(await people(roomA)).toEqual(["Mina", "Mina L."]);
  });
});

describe("room expiry label (ADR-0010)", () => {
  it("shows when the room expires, and a visitor can click to keep it forever", async () => {
    const roomId = await openRoomPage();
    render(<App />);
    fireEvent.change(screen.getByPlaceholderText("Your name"), { target: { value: "Keeper" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Join" })));

    const label = await screen.findByRole("button", { name: "Expires in 30 days if idle" }, { timeout: 10_000 });
    await act(async () => fireEvent.click(label));
    expect(await screen.findByRole("button", { name: "Never expires" }, { timeout: 10_000 })).toBeTruthy();

    const { rows } = await pool.query("SELECT keep_forever FROM rooms WHERE id = $1", [roomId]);
    expect(rows[0].keep_forever).toBe(true);
  });
});

describe("Regression tests", () => {
  it("draws the attach button's paperclip itself, not with the 📎 emoji (Clippy on Windows)", async () => {
    // Bug (reported by 3XIA00, 2026-12-11, screenshot attach_button.png): the button was the
    // 📎 emoji, which Windows draws as Clippy, the Office assistant with eyes, not a plain
    // paperclip; each system draws emoji differently. Fixed: an inline SVG paperclip that
    // looks the same everywhere and takes the text color.
    localStorage.clear();
    await openRoomPage();
    render(<App />);
    fireEvent.change(screen.getByPlaceholderText("Your name"), { target: { value: "Mina" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Join" })));
    const attach = await screen.findByRole("button", { name: "Attach a .txt or .md file" }, { timeout: 10_000 });
    expect(attach.textContent).not.toContain("📎");
    expect(attach.querySelector("svg path")).not.toBeNull();
  });

  it("brings back an earlier identity in the room after using another name, by button or by typing it (QST-ROOM-IDENTITIES)", async () => {
    // Bug (reported by 3XIA00, 2026-12-04, screenshot same_id_but_different_side.png): joined
    // as "3XIA00" and wrote; reloaded and joined under a second name; reloaded and typed
    // "3XIA00" again. The first message then showed on the left. The page kept ONE identity
    // per room, so the second name replaced the first, and typing "3XIA00" made a new
    // participant with the same name. Fixed: the page keeps every identity it used in the
    // room; each gets a "Continue as …" button, and typing one of those names resumes it.
    // The second half is 3XIA00's follow-up: a name used in another room since then must not
    // push the room's own names out.
    localStorage.clear();
    const joinTyping = async (name: string) => {
      fireEvent.change(screen.getByPlaceholderText("Your name"), { target: { value: name } });
      await act(async () => fireEvent.click(screen.getByRole("button", { name: "Join" })));
      await screen.findByPlaceholderText("Write a message", {}, { timeout: 10_000 });
    };
    const say = async (text: string) => {
      fireEvent.change(screen.getByPlaceholderText("Write a message"), { target: { value: text } });
      await act(async () => fireEvent.click(screen.getByRole("button", { name: "Send" })));
      await screen.findByText(text, {}, { timeout: 10_000 });
    };
    const continueButtons = () =>
      screen.queryAllByRole("button", { name: /^Continue as / }).map((b) => b.textContent);
    const participants = async (roomId: string) =>
      (await pool.query("SELECT count(*)::int AS n FROM participants WHERE room_id = $1", [roomId])).rows[0].n;
    const openRoom = (roomId: string) => jsdom.reconfigure({ url: `http://localhost:${port}/#/r/${roomId}` });

    const roomA = await openRoomPage();
    let page = render(<App />);
    await joinTyping("3XIA00");
    await say("first, as 3XIA00");
    page.unmount();

    page = render(<App />); // reload, and join under a second name
    await joinTyping("Mina");
    page.unmount();

    // Reload: both names are offered, newest first; typing the first one brings it back.
    page = render(<App />);
    expect(continueButtons()).toEqual(["Continue as Mina", "Continue as 3XIA00"]);
    await joinTyping("3XIA00");
    const first = await screen.findByText("first, as 3XIA00", {}, { timeout: 10_000 });
    expect(first.closest("li")?.className).toBe("mine");
    expect(await participants(roomA)).toBe(2); // 3XIA00 and Mina; no second 3XIA00
    page.unmount();

    // Follow-up: a third name in another room, then back to room A.
    await openRoomPage();
    page = render(<App />);
    await joinTyping("Leo");
    page.unmount();
    openRoom(roomA);
    page = render(<App />);
    expect(continueButtons()).toEqual(["Continue as 3XIA00", "Continue as Mina", "Continue as Leo"]);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Continue as 3XIA00" })));
    const again = await screen.findByText("first, as 3XIA00", {}, { timeout: 10_000 });
    expect(again.closest("li")?.className).toBe("mine");
    expect(await participants(roomA)).toBe(2);
  });

  it("still knows people who joined before identities were kept as a list", async () => {
    // Visitors who joined before QST-ROOM-IDENTITIES have their identity under the old
    // one-per-room key. They must still get "Continue as …", not be forgotten by the update.
    localStorage.clear();
    const roomId = await openRoomPage();
    render(<App />);
    fireEvent.change(screen.getByPlaceholderText("Your name"), { target: { value: "Early" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Join" })));
    await screen.findByPlaceholderText("Write a message", {}, { timeout: 10_000 });
    const saved = localStorage.getItem(`agentRooms.identities.${roomId}`)!;
    cleanup();
    // Put the browser back in the old shape: one identity, under the old key.
    localStorage.clear();
    localStorage.setItem(`agentRooms.identity.${roomId}`, JSON.stringify(JSON.parse(saved)[0]));

    render(<App />);
    expect(screen.getByRole("button", { name: "Continue as Early" })).toBeTruthy();
  });

  it("heals itself after the server restarts: no 'Reload', same person, missed messages appear (ADR-0008)", async () => {
    // Bug (reported by 3XIA00, 2026-11-24): a deployed room left open showed "Disconnected.
    // Reload the page to rejoin." Render's free server can restart or sleep, and browsers
    // drop connections of frozen tabs; the page treated any drop as the end. Fixed: the page
    // reconnects with backoff and resumes as the same participant; `joined` brings the history.
    const roomId = await openRoomPage();
    render(<App />);
    fireEvent.change(screen.getByPlaceholderText("Your name"), { target: { value: "Stayer" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Join" })));
    await screen.findByPlaceholderText("Write a message", {}, { timeout: 10_000 });

    // The server restarts (as Render's free tier may at any time) …
    await act(async () => {
      await app.close();
      await startApp(port);
    });
    // … and a friend writes while the page is still reconnecting.
    const friend = await app.rooms.addParticipant(roomId, "human", "Friend");
    await app.rooms.postMessage(friend, "did you miss me?");

    expect(await screen.findByText("did you miss me?", {}, { timeout: 15_000 })).toBeTruthy();
    expect(screen.queryByText(/Reload the page/)).toBeNull();
    await screen.findByPlaceholderText("Write a message", {}, { timeout: 10_000 }); // usable again
    const { rows } = await pool.query(
      "SELECT count(*)::int AS n FROM participants WHERE room_id = $1 AND display_name = 'Stayer'",
      [roomId],
    );
    expect(rows[0].n).toBe(1); // resumed, not joined twice
  });

  it("updates the 'demo agent is resting' note live when the owner flips the switch (ADR-0009)", async () => {
    // Bug (reported by 3XIA00, 2026-11-30, screenshot agent_resting_notification): a room page
    // opened while the demo agent was off kept saying "resting" after the owner turned it on.
    // The page fetched /api/status once on mount and never again, while the server already
    // said {"demoAgent": true}. Fixed: the status comes with `joined`, and every switch flip is
    // pushed to open rooms as a `status` event over their WebSocket.
    await openRoomPage();
    render(<App />);
    fireEvent.change(screen.getByPlaceholderText("Your name"), { target: { value: "Watcher" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Join" })));
    await screen.findByText(/demo agent is resting/, {}, { timeout: 10_000 });

    const flip = (on: boolean) =>
      fetch(`http://localhost:${port}/api/admin/settings`, {
        method: "POST",
        headers: { Authorization: `Bearer ${ADMIN}`, "Content-Type": "application/json" },
        body: JSON.stringify({ demoAgent: on }),
      });
    await act(async () => void (await flip(true)));
    await waitFor(() => expect(screen.queryByText(/demo agent is resting/)).toBeNull(), { timeout: 10_000 });

    await act(async () => void (await flip(false)));
    await screen.findByText(/demo agent is resting/, {}, { timeout: 10_000 }); // and back, no reload
  });

  it("survives leaving the chat when the browser's scrollIntoView returns a Promise (M1 blank page)", async () => {
    // Bug: 3XIA00 joined a room and the page turned white: "TypeError: destroy is not a
    // function". The scroll effect was written `useEffect(() => ref.current?.scrollIntoView(...))`,
    // so it *returned* scrollIntoView's result. Current Chrome returns a Promise there; React
    // took it as the effect's cleanup and crashed calling it when StrictMode unmounted the
    // chat. Fixed by giving the effect a block body (it returns nothing).
    await openRoomPage();
    const view = render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
    fireEvent.change(screen.getByPlaceholderText("Your name"), { target: { value: "Scroller" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Join" })));
    await screen.findByPlaceholderText("Write a message", {}, { timeout: 10_000 });

    // Leaving the page runs every effect's cleanup. With the bug, this threw.
    expect(() => view.unmount()).not.toThrow();
  });

  it("joins exactly once and never shows 'Disconnected' when StrictMode remounts the chat (M1 two-tab check)", async () => {
    // Bug (found 2026-11-19 while chasing 3XIA00's "page turned white after Join"):
    // StrictMode mounts the chat, unmounts it, and mounts it again. The first mount's
    // WebSocket was closed while still connecting, which (a) throws/logs "WebSocket is closed
    // before the connection is established", and (b) fires that dead socket's onclose, which
    // could set "Disconnected. Reload the page" *after* the live socket had joined.
    // Fix: cleanup marks the socket disposed; a still-connecting socket closes itself on open
    // without joining; a disposed socket never touches state.
    const roomId = await openRoomPage();
    render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
    fireEvent.change(screen.getByPlaceholderText("Your name"), { target: { value: "Once" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Join" })));
    await screen.findByPlaceholderText("Write a message", {}, { timeout: 10_000 });

    // Give the discarded socket time to connect, close, and (formerly) clobber the status.
    await act(() => new Promise((resolve) => setTimeout(resolve, 1_000)));
    expect(screen.queryByText(/Disconnected/)).toBeNull();

    // Exactly one participant: the discarded socket must not have joined as a ghost.
    const { rows } = await pool.query("SELECT count(*)::int AS n FROM participants WHERE room_id = $1", [
      roomId,
    ]);
    expect(rows[0].n).toBe(1);
  });

  it("tells the browser the message box is chat text, so it doesn't offer saved credit cards", async () => {
    // Bug (reported by 3XIA00, 2026-12-03, screenshot): clicking the message box made Chrome
    // pop up the visitor's saved Visa cards. The box was a bare <input> with no name and no
    // autocomplete hint, so Chrome's autofill guessed its purpose and guessed "card". A
    // friend could pick a card by accident and post its details into the room.
    // Fix: the box says what it is (name="message") and opts out of autofill
    // (autocomplete="off"). jsdom has no autofill, so this checks the hint Chrome reads;
    // whether the pop-up is gone is checked by hand in real Chrome after deploying.
    await openRoomPage();
    render(<App />);
    fireEvent.change(screen.getByPlaceholderText("Your name"), { target: { value: "Typist" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Join" })));
    const composer = await screen.findByPlaceholderText("Write a message", {}, { timeout: 10_000 });
    expect(composer.getAttribute("autocomplete")).toBe("off");
    expect(composer.getAttribute("name")).toBe("message");
  });

  it("tells the browser the name box is a chat name, so it doesn't offer saved names and cards", async () => {
    // Bug (reported by 3XIA00, 2026-12-03, after the message box fix above): typing a name to
    // join a room, Chrome offered the visitor's saved name and credit cards. Same cause: a
    // bare <input> with no name and no autocomplete hint. Fix: name="displayName" and
    // autocomplete="off" (the page already suggests your last name itself). As above, jsdom
    // has no autofill: this checks the hint Chrome reads, and real Chrome is checked by hand.
    await openRoomPage();
    render(<App />);
    const nameBox = screen.getByPlaceholderText("Your name");
    expect(nameBox.getAttribute("autocomplete")).toBe("off");
    expect(nameBox.getAttribute("name")).toBe("displayName");
  });
});
