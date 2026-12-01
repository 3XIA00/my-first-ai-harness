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

export function saveIdentity(roomId: string, identity: RememberedIdentity): void {
  try {
    localStorage.setItem(key(roomId), JSON.stringify(identity));
  } catch {
    // Not remembered this time; nothing else depends on it.
  }
}
