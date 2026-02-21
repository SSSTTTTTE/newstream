import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import http from "node:http";
import { Server } from "socket.io";
import { z } from "zod";
import { env } from "./config/env.js";
import { initSchema } from "./db/schema.js";
import { signAdminJwt } from "./services/authService.js";
import {
  createAccessSession,
  revokeAccessByRoom,
  revokeAccessByToken
} from "./services/accessSessionService.js";
import { requireAdmin } from "./services/httpAuthMiddleware.js";
import { initMediaService } from "./services/mediaService.js";
import {
  consumeTokenAtomic,
  archiveExpiredEndedRooms,
  createStreamerToken,
  createViewerToken,
  deleteRoomRecord,
  deleteTokenRecord,
  getLatestTokenByRole,
  listRooms,
  listTokensForRoom,
  revokeToken
} from "./services/tokenRoomService.js";
import { logger } from "./utils/logger.js";

if (process.env.NODE_ENV === "production" && env.JWT_SECRET === "replace_with_at_least_16_chars") {
  logger.warn("JWT_SECRET 仍为默认值，生产环境请立即修改 .env 中的 JWT_SECRET");
}

initSchema();

const app = express();
app.use(express.json());
app.use(cookieParser());
app.use(
  cors({
    origin: env.FRONTEND_ORIGIN,
    credentials: true
  })
);

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: env.FRONTEND_ORIGIN,
    credentials: true
  }
});

const mediaService = await initMediaService(io);

function roomStatus(room: ReturnType<typeof listRooms>[number]) {
  if (room.paused) return "被暂停";
  if (room.streamerOnline) return "直播中";
  return "未开播";
}

function runArchiveSweep() {
  const archived = archiveExpiredEndedRooms(env.ARCHIVE_RETENTION_DAYS);
  if (!archived.roomIds.length) return;

  for (const roomId of archived.roomIds) {
    const accessKeys = revokeAccessByRoom(roomId);
    mediaService.disconnectAccessKeys(accessKeys, "revoked");
    mediaService.endRoomForDelete(roomId);
  }

  logger.info(
    {
      retentionDays: env.ARCHIVE_RETENTION_DAYS,
      roomDeletedCount: archived.roomDeletedCount,
      tokenDeletedCount: archived.tokenDeletedCount
    },
    "archive sweep completed"
  );
}

app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

app.post("/api/admin/login", (req, res) => {
  const schema = z.object({ username: z.string(), password: z.string() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "INVALID_PAYLOAD" });
    return;
  }

  const { username, password } = parsed.data;
  if (username !== env.ADMIN_USERNAME || password !== env.ADMIN_PASSWORD) {
    res.status(401).json({ error: "INVALID_CREDENTIALS" });
    return;
  }

  const token = signAdminJwt(username);
  res.cookie("admin_session", token, {
    httpOnly: true,
    sameSite: "lax",
    secure: env.COOKIE_SECURE,
    maxAge: 12 * 60 * 60 * 1000,
    path: "/"
  });

  res.json({ ok: true, username });
});

app.post("/api/admin/logout", requireAdmin, (_req, res) => {
  res.clearCookie("admin_session", { path: "/", httpOnly: true, secure: env.COOKIE_SECURE, sameSite: "lax" });
  res.json({ ok: true });
});

app.get("/api/admin/me", requireAdmin, (req, res) => {
  res.json({ ok: true, username: req.admin?.username });
});

app.get("/api/admin/rooms", requireAdmin, (_req, res) => {
  const rooms = listRooms().map((room) => {
    const latestViewer = getLatestTokenByRole(room.roomId, "viewer");
    const streamerToken = getLatestTokenByRole(room.roomId, "streamer");
    return {
      ...room,
      statusText: roomStatus(room),
      streamerToken: streamerToken?.token ?? null,
      streamerUrl: streamerToken?.token ? `${env.PUBLIC_BASE_URL}/stream/${streamerToken.token}` : null,
      latestViewerToken: latestViewer?.token ?? null,
      latestViewerUrl: latestViewer?.token ? `${env.PUBLIC_BASE_URL}/watch/${latestViewer.token}` : null
    };
  });
  res.json({ rooms });
});

app.get("/api/admin/rooms/:roomId/tokens", requireAdmin, (req, res) => {
  const tokens = listTokensForRoom(req.params.roomId);
  res.json({ tokens });
});

app.post("/api/admin/streamers", requireAdmin, (req, res) => {
  const parsed = z.object({ streamerName: z.string().min(1) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "INVALID_PAYLOAD" });
    return;
  }

  const { roomId, token } = createStreamerToken(parsed.data.streamerName);
  logger.info({ roomId, role: "streamer", token }, "token created");

  res.json({
    roomId,
    token,
    url: `${env.PUBLIC_BASE_URL}/stream/${token}`
  });
});

app.post("/api/admin/rooms/:roomId/viewer-links", requireAdmin, (req, res) => {
  const parsed = z
    .object({ maxViewers: z.coerce.number().int().min(1).max(50).default(10) })
    .safeParse(req.body ?? {});

  if (!parsed.success) {
    res.status(400).json({ error: "INVALID_PAYLOAD" });
    return;
  }

  try {
    const { token, roomId, maxViewers } = createViewerToken(req.params.roomId, parsed.data.maxViewers);
    logger.info({ roomId, role: "viewer", token, maxViewers }, "token created");
    res.json({
      roomId,
      token,
      maxViewers,
      url: `${env.PUBLIC_BASE_URL}/watch/${token}`
    });
  } catch (error) {
    if ((error as Error).message === "ROOM_NOT_FOUND") {
      res.status(404).json({ error: "ROOM_NOT_FOUND" });
      return;
    }
    res.status(500).json({ error: "INTERNAL_ERROR" });
  }
});

app.post("/api/admin/tokens/:token/revoke", requireAdmin, (req, res) => {
  const token = req.params.token;
  const updated = revokeToken(token);
  const accessKeys = revokeAccessByToken(token);
  mediaService.disconnectAccessKeys(accessKeys, "revoked");
  logger.info({ token, updated }, "token revoked");
  res.json({ ok: true, updated });
});

app.post("/api/admin/rooms/:roomId/pause", requireAdmin, (req, res) => {
  mediaService.pauseRoom(req.params.roomId);
  logger.info({ roomId: req.params.roomId }, "room paused");
  res.json({ ok: true });
});

app.delete("/api/admin/rooms/:roomId", requireAdmin, (req, res) => {
  const roomId = req.params.roomId;
  const roomTokens = listTokensForRoom(roomId);
  const accessKeysFromToken = roomTokens.flatMap((t) => revokeAccessByToken(t.token));
  const accessKeysFromRoom = revokeAccessByRoom(roomId);
  const accessKeys = [...new Set([...accessKeysFromToken, ...accessKeysFromRoom])];
  mediaService.disconnectAccessKeys(accessKeys, "revoked");
  mediaService.endRoomForDelete(roomId);
  const result = deleteRoomRecord(roomId);
  logger.info({ roomId, ...result }, "room deleted");
  res.json({ ok: true, ...result });
});

app.delete("/api/admin/tokens/:token", requireAdmin, (req, res) => {
  const token = req.params.token;
  const accessKeys = revokeAccessByToken(token);
  mediaService.disconnectAccessKeys(accessKeys, "revoked");
  const deleted = deleteTokenRecord(token);
  logger.info({ token, deleted }, "token deleted");
  res.json({ ok: true, deleted });
});

app.post("/api/public/consume", (req, res) => {
  const parsed = z
    .object({
      token: z.string().min(10),
      role: z.enum(["streamer", "viewer"])
    })
    .safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({ error: "INVALID_PAYLOAD" });
    return;
  }

  const result = consumeTokenAtomic(parsed.data.token, parsed.data.role);
  if (!result.ok) {
    res.status(410).json({ error: result.reason });
    return;
  }

  const access = createAccessSession({
    token: parsed.data.token,
    roomId: result.room.roomId,
    role: parsed.data.role,
    streamerName: result.room.streamerName,
    maxViewers: result.token.maxViewers ?? 10
  });

  logger.info({ token: parsed.data.token, role: parsed.data.role, roomId: result.room.roomId }, "token consumed");

  res.json({
    ok: true,
    accessKey: access.accessKey,
    roomId: result.room.roomId,
    streamerName: result.room.streamerName,
    maxViewers: result.token.maxViewers ?? 10,
    iceServers: [
      { urls: "stun:stun.l.google.com:19302" },
      ...(env.TURN_URL && env.TURN_USERNAME && env.TURN_CREDENTIAL
        ? [
            {
              urls: env.TURN_URL,
              username: env.TURN_USERNAME,
              credential: env.TURN_CREDENTIAL
            }
          ]
        : [])
    ]
  });
});

server.listen(env.PORT, () => {
  runArchiveSweep();
  setInterval(runArchiveSweep, env.ARCHIVE_SWEEP_MINUTES * 60 * 1000);
  logger.info({ port: env.PORT }, "server started");
});
