// Remembering who you are in a room, in this browser (ADR-0008 QST-RESUME-SCOPE = B).
// Per room, so being "Mina" in one room says nothing about another. Storage can be blocked
// (private windows, disabled site data), so every access is guarded and the page works
// without it: you're just asked for a name again.
export interface RememberedIdentity {
  participantId: string;
  displayName: string;
}

const key = (roomId: string) => `agentRooms.identity.${roomId}`;

export function loadIdentity(roomId: string): RememberedIdentity | null {
  try {
    const raw = localStorage.getItem(key(roomId));
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<RememberedIdentity>;
    return typeof v.participantId === "string" && typeof v.displayName === "string"
      ? { participantId: v.participantId, displayName: v.displayName }
      : null;
  } catch {
    return null;
  }
}

// The last name used in any room (ADR-0008 QST-NAME-PREFILL = A, refined): only a suggestion
// for the name box. It never resumes anyone, since participants belong to one room.
const LAST_NAME_KEY = "agentRooms.lastName";

export function saveIdentity(roomId: string, identity: RememberedIdentity): void {
  try {
    localStorage.setItem(key(roomId), JSON.stringify(identity));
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

/**
 * The last name used anywhere, when it should get its own "Continue as …" button (as a new
 * participant): always in a room you're new to; in a room you've been in, only if it differs
 * from the name you had there (that one has its own button, which resumes you).
 */
export function otherName(remembered: RememberedIdentity | null, lastName: string): string | null {
  return lastName && lastName !== remembered?.displayName ? lastName : null;
}
