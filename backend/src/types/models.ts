export type TokenRole = "streamer" | "viewer";

export interface TokenRow {
  token: string;
  role: TokenRole;
  roomId: string;
  createdAt: string;
  usedAt: string | null;
  revokedAt: string | null;
  maxViewers: number | null;
}

export interface RoomRow {
  roomId: string;
  streamerName: string;
  streamerOnline: number;
  viewerCount: number;
  paused: number;
  startedAt: string | null;
  endedAt: string | null;
  createdAt: string;
}

export interface AccessSession {
  accessKey: string;
  roomId: string;
  role: TokenRole;
  token: string;
  streamerName: string;
  maxViewers: number;
  createdAt: number;
}
