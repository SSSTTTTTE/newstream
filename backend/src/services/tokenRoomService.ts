import { readOnly, transaction } from "../db/store.js";
import type { RoomRow, TokenRole, TokenRow } from "../types/models.js";
import { nowIso, randomRoomId, randomToken } from "../utils/ids.js";

export function createStreamerToken(streamerName: string) {
  const roomId = randomRoomId();
  const token = randomToken();
  const createdAt = nowIso();

  transaction((db) => {
    const room: RoomRow = {
      roomId,
      streamerName,
      streamerOnline: 0,
      viewerCount: 0,
      paused: 0,
      startedAt: null,
      endedAt: null,
      createdAt
    };
    const tokenRow: TokenRow = {
      token,
      role: "streamer",
      roomId,
      createdAt,
      usedAt: null,
      revokedAt: null,
      maxViewers: null
    };

    db.rooms.push(room);
    db.tokens.push(tokenRow);
  });

  return { roomId, token };
}

export function createViewerToken(roomId: string, maxViewers = 10) {
  return transaction((db) => {
    const room = db.rooms.find((r) => r.roomId === roomId);
    if (!room) throw new Error("ROOM_NOT_FOUND");

    const existing = db.tokens
      .filter((t) => t.roomId === roomId && t.role === "viewer" && !t.revokedAt)
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0];
    if (existing) {
      return { token: existing.token, roomId, maxViewers: existing.maxViewers ?? maxViewers, reused: true };
    }

    const token = randomToken();
    const tokenRow: TokenRow = {
      token,
      role: "viewer",
      roomId,
      createdAt: nowIso(),
      usedAt: null,
      revokedAt: null,
      maxViewers
    };
    db.tokens.push(tokenRow);

    return { token, roomId, maxViewers, reused: false };
  });
}

export function consumeTokenAtomic(token: string, role: TokenRole) {
  return transaction((db) => {
    const tokenRow = db.tokens.find((t) => t.token === token);
    if (!tokenRow) return { ok: false as const, reason: "NOT_FOUND" as const };
    if (tokenRow.role !== role) return { ok: false as const, reason: "ROLE_MISMATCH" as const };
    if (tokenRow.revokedAt) return { ok: false as const, reason: "REVOKED" as const };
    if (!tokenRow.usedAt) tokenRow.usedAt = nowIso();
    const room = db.rooms.find((r) => r.roomId === tokenRow.roomId);
    if (!room) return { ok: false as const, reason: "NOT_FOUND" as const };

    return { ok: true as const, token: tokenRow, room };
  });
}

export function revokeToken(token: string) {
  return transaction((db) => {
    const tokenRow = db.tokens.find((t) => t.token === token);
    if (!tokenRow) return false;
    if (!tokenRow.revokedAt) tokenRow.revokedAt = nowIso();
    return true;
  });
}

export function getToken(token: string) {
  return readOnly((db) => db.tokens.find((t) => t.token === token));
}

export function listRooms() {
  return readOnly((db) =>
    [...db.rooms].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
  );
}

export function getRoom(roomId: string) {
  return readOnly((db) => db.rooms.find((r) => r.roomId === roomId));
}

export function listTokensForRoom(roomId: string) {
  return readOnly((db) =>
    db.tokens.filter((t) => t.roomId === roomId).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
  );
}

export function getLatestAvailableViewerToken(roomId: string) {
  return readOnly((db) => {
    const token = db.tokens
      .filter((t) => t.roomId === roomId && t.role === "viewer" && !t.revokedAt && !t.usedAt)
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0];
    return token ?? null;
  });
}

export function getLatestTokenByRole(roomId: string, role: TokenRole) {
  return readOnly((db) => {
    const token = db.tokens
      .filter((t) => t.roomId === roomId && t.role === role && !t.revokedAt)
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0];
    return token ?? null;
  });
}

export function deleteRoomRecord(roomId: string) {
  return transaction((db) => {
    const roomBefore = db.rooms.length;
    const tokenBefore = db.tokens.length;
    db.rooms = db.rooms.filter((r) => r.roomId !== roomId);
    db.tokens = db.tokens.filter((t) => t.roomId !== roomId);
    return {
      roomDeleted: roomBefore !== db.rooms.length,
      tokenDeletedCount: tokenBefore - db.tokens.length
    };
  });
}

export function deleteTokenRecord(token: string) {
  return transaction((db) => {
    const before = db.tokens.length;
    db.tokens = db.tokens.filter((t) => t.token !== token);
    return before !== db.tokens.length;
  });
}

export function archiveExpiredEndedRooms(retentionDays: number) {
  const cutoff = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
  const roomIds = readOnly((db) =>
    db.rooms
      .filter((room) => room.streamerOnline === 0 && room.endedAt && Date.parse(room.endedAt) <= cutoff)
      .map((room) => room.roomId)
  );

  if (!roomIds.length) {
    return { roomIds: [], roomDeletedCount: 0, tokenDeletedCount: 0 };
  }

  const result = transaction((db) => {
    const roomBefore = db.rooms.length;
    const tokenBefore = db.tokens.length;
    const roomIdSet = new Set(roomIds);
    db.rooms = db.rooms.filter((r) => !roomIdSet.has(r.roomId));
    db.tokens = db.tokens.filter((t) => !roomIdSet.has(t.roomId));
    return {
      roomDeletedCount: roomBefore - db.rooms.length,
      tokenDeletedCount: tokenBefore - db.tokens.length
    };
  });

  return { roomIds, ...result };
}

export function setRoomLive(roomId: string) {
  transaction((db) => {
    const room = db.rooms.find((r) => r.roomId === roomId);
    if (!room) return;
    room.streamerOnline = 1;
    room.paused = 0;
    room.startedAt = room.startedAt ?? nowIso();
    room.endedAt = null;
  });
}

export function setRoomEnded(roomId: string, paused: boolean) {
  transaction((db) => {
    const room = db.rooms.find((r) => r.roomId === roomId);
    if (!room) return;
    room.streamerOnline = 0;
    room.paused = paused ? 1 : 0;
    room.viewerCount = 0;
    room.endedAt = nowIso();
  });
}

export function setViewerCount(roomId: string, count: number) {
  transaction((db) => {
    const room = db.rooms.find((r) => r.roomId === roomId);
    if (!room) return;
    room.viewerCount = count;
  });
}
