import { randomToken } from "../utils/ids.js";
import type { AccessSession, TokenRole } from "../types/models.js";

const accessSessions = new Map<string, AccessSession>();
const tokenToAccess = new Map<string, Set<string>>();

export function createAccessSession(input: {
  roomId: string;
  role: TokenRole;
  token: string;
  streamerName: string;
  maxViewers: number;
}) {
  const accessKey = randomToken(24);
  const session: AccessSession = {
    accessKey,
    roomId: input.roomId,
    role: input.role,
    token: input.token,
    streamerName: input.streamerName,
    maxViewers: input.maxViewers,
    createdAt: Date.now()
  };
  accessSessions.set(accessKey, session);
  const existing = tokenToAccess.get(input.token) ?? new Set<string>();
  existing.add(accessKey);
  tokenToAccess.set(input.token, existing);
  return session;
}

export function getAccessSession(accessKey: string) {
  return accessSessions.get(accessKey);
}

export function revokeAccessByToken(token: string) {
  const keys = tokenToAccess.get(token);
  if (!keys) return [];
  const revoked: string[] = [];
  for (const key of keys) {
    if (accessSessions.delete(key)) revoked.push(key);
  }
  tokenToAccess.delete(token);
  return revoked;
}

export function removeAccessSession(accessKey: string) {
  const session = accessSessions.get(accessKey);
  if (!session) return;
  accessSessions.delete(accessKey);
  const set = tokenToAccess.get(session.token);
  if (!set) return;
  set.delete(accessKey);
  if (!set.size) tokenToAccess.delete(session.token);
}

export function revokeAccessByRoom(roomId: string) {
  const keys: string[] = [];
  for (const [accessKey, session] of accessSessions.entries()) {
    if (session.roomId === roomId) keys.push(accessKey);
  }
  for (const key of keys) {
    const session = accessSessions.get(key);
    if (!session) continue;
    accessSessions.delete(key);
    const set = tokenToAccess.get(session.token);
    if (!set) continue;
    set.delete(key);
    if (!set.size) tokenToAccess.delete(session.token);
  }
  return keys;
}
