// Remembering who you are in a room, in this browser (ADR-0008 QST-RESUME-SCOPE = B).
// Per room, so being "Mina" in one room says nothing about another. Storage can be blocked
// (private windows, disabled site data), so every access is guarded and the page works
// without it: you're just asked for a name again.
//
// Every identity this browser has used in a room is kept, newest first (QST-ROOM-IDENTITIES
// = B). Before that, only the latest was kept, so joining under a second name forgot the
// first one, and typing the first name again made a new participant with the same name.
export interface RememberedIdentity {
  participantId: string;
  displayName: string;
}

/** How many identities per room are kept (newest first), and how many get a button. */
export const KEPT_PER_ROOM = 10;
export const BUTTONS_PER_ROOM = 3;

const listKey = (roomId: string) => `agentRooms.identities.${roomId}`;
/** Where one identity per room was kept until QST-ROOM-IDENTITIES; still read, so nobody is forgotten. */
const oldKey = (roomId: string) => `agentRooms.identity.${roomId}`;

function isIdentity(v: unknown): v is RememberedIdentity {
  const o = v as Partial<RememberedIdentity> | null;
  return typeof o?.participantId === "string" && typeof o.displayName === "string";
}

/** This browser's identities in the room, newest first. */
export function loadIdentities(roomId: string): RememberedIdentity[] {
  try {
    const raw = localStorage.getItem(listKey(roomId));
    if (raw) {
      const list = JSON.parse(raw) as unknown;
      return Array.isArray(list)
        ? list.filter(isIdentity).map(({ participantId, displayName }) => ({ participantId, displayName }))
        : [];
    }
    const old = localStorage.getItem(oldKey(roomId));
    const v = old ? (JSON.parse(old) as unknown) : null;
    return isIdentity(v) ? [{ participantId: v.participantId, displayName: v.displayName }] : [];
  } catch {
    return [];
  }
}

// The last name used in any room (ADR-0008 QST-NAME-PREFILL = A, refined): offered as a
// button. It never resumes anyone by itself, since participants belong to one room.
const LAST_NAME_KEY = "agentRooms.lastName";

/** Remember joining the room as this identity: it moves to the front of the room's list. */
export function saveIdentity(roomId: string, identity: RememberedIdentity): void {
  try {
    const rest = loadIdentities(roomId).filter((i) => i.participantId !== identity.participantId);
    localStorage.setItem(listKey(roomId), JSON.stringify([identity, ...rest].slice(0, KEPT_PER_ROOM)));
    localStorage.setItem(LAST_NAME_KEY, identity.displayName);
  } catch {
    // Not remembered this time; nothing else depends on it.
  }
}

export function loadLastName(): string {
  try {
    return localStorage.getItem(LAST_NAME_KEY) ?? "";
  } catch {
    return "";
  }
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * The identity this browser already had in the room under this name (newest if several), so
 * typing your old name brings you back instead of making a second "you". Matches only this
 * browser's own saved identities: typing someone else's name never takes them over.
 */
export function identityNamed(identities: RememberedIdentity[], name: string): RememberedIdentity | null {
  return identities.find((i) => sameName(i.displayName, name)) ?? null;
}

/** The "Continue as …" buttons that resume someone: the newest few, one per name. */
export function resumeButtons(identities: RememberedIdentity[]): RememberedIdentity[] {
  const shown: RememberedIdentity[] = [];
  for (const i of identities) {
    if (!shown.some((s) => sameName(s.displayName, i.displayName))) shown.push(i);
    if (shown.length === BUTTONS_PER_ROOM) break;
  }
  return shown;
}

/**
 * The last name used anywhere, when it should get its own "Continue as …" button (joining as
 * a new participant): unless this browser already used that name in the room, in which case
 * typing or clicking it resumes that identity instead.
 */
export function otherName(identities: RememberedIdentity[], lastName: string): string | null {
  return lastName && !identityNamed(identities, lastName) ? lastName : null;
}
