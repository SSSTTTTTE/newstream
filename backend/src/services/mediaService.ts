import * as mediasoup from "mediasoup";
import { Server, Socket } from "socket.io";
import { env } from "../config/env.js";
import { logger } from "../utils/logger.js";
import { getAccessSession, removeAccessSession } from "./accessSessionService.js";
import { getRoom, setRoomEnded, setRoomLive, setViewerCount } from "./tokenRoomService.js";

type EndReason = "streamer_left" | "paused" | "revoked" | "ended";
type Worker = any;
type Router = any;
type Producer = any;
type Consumer = any;
type WebRtcTransport = any;
type DtlsParameters = any;
type MediaKind = "audio" | "video";
type RtpCapabilities = any;
type RtpParameters = any;

interface PeerState {
  socket: Socket;
  accessKey: string;
  roomId: string;
  role: "streamer" | "viewer";
  transports: Map<string, WebRtcTransport>;
  producers: Map<string, Producer>;
  consumers: Map<string, Consumer>;
}

interface RoomState {
  roomId: string;
  router: Router;
  peers: Map<string, PeerState>;
  streamerSocketId: string | null;
  audioProducer: Producer | null;
  videoProducer: Producer | null;
  ended: boolean;
  paused: boolean;
}

const roomStates = new Map<string, RoomState>();
const accessToSocket = new Map<string, Set<string>>();
const socketToAccess = new Map<string, string>();

let worker: Worker;

async function createWorker() {
  worker = await mediasoup.createWorker({
    logLevel: "warn",
    rtcMinPort: env.MEDIASOUP_MIN_PORT,
    rtcMaxPort: env.MEDIASOUP_MAX_PORT
  });
  worker.on("died", () => {
    logger.error("mediasoup worker died, exiting in 2 seconds");
    setTimeout(() => process.exit(1), 2000);
  });
}

async function ensureRoomState(roomId: string): Promise<RoomState> {
  const cached = roomStates.get(roomId);
  if (cached) return cached;

  const mediaCodecs = [
    {
      kind: "audio" as MediaKind,
      mimeType: "audio/opus",
      clockRate: 48000,
      channels: 2
    },
    {
      kind: "video" as MediaKind,
      mimeType: "video/VP8",
      clockRate: 90000,
      parameters: { "x-google-start-bitrate": 1000 }
    }
  ];

  const router = await worker.createRouter({ mediaCodecs });
  const room = getRoom(roomId);
  const state: RoomState = {
    roomId,
    router,
    peers: new Map(),
    streamerSocketId: null,
    audioProducer: null,
    videoProducer: null,
    ended: Boolean(room?.endedAt && !room.streamerOnline),
    paused: room?.paused === 1
  };
  roomStates.set(roomId, state);
  return state;
}

function addAccessSocket(accessKey: string, socketId: string) {
  const set = accessToSocket.get(accessKey) ?? new Set<string>();
  set.add(socketId);
  accessToSocket.set(accessKey, set);
  socketToAccess.set(socketId, accessKey);
}

function removeAccessSocket(socketId: string) {
  const accessKey = socketToAccess.get(socketId);
  if (!accessKey) return;
  socketToAccess.delete(socketId);
  const set = accessToSocket.get(accessKey);
  if (!set) return;
  set.delete(socketId);
  if (!set.size) {
    accessToSocket.delete(accessKey);
    removeAccessSession(accessKey);
  }
}

function closePeerResources(peer: PeerState) {
  for (const consumer of peer.consumers.values()) consumer.close();
  for (const producer of peer.producers.values()) producer.close();
  for (const transport of peer.transports.values()) transport.close();
  peer.consumers.clear();
  peer.producers.clear();
  peer.transports.clear();
}

function cleanupRoomState(roomId: string) {
  const state = roomStates.get(roomId);
  if (!state) return;
  for (const peer of state.peers.values()) {
    closePeerResources(peer);
  }
  state.peers.clear();
  state.audioProducer?.close();
  state.videoProducer?.close();
  state.audioProducer = null;
  state.videoProducer = null;
  state.streamerSocketId = null;
  state.router.close();
  roomStates.delete(roomId);
}

function roomLiveStatus(state: RoomState) {
  if (state.paused) return "paused";
  if (state.ended) return "ended";
  if (state.streamerSocketId && (state.videoProducer || state.audioProducer)) return "live";
  return "offline";
}

function pushRoomStatus(io: Server, roomId: string, reason?: string) {
  const state = roomStates.get(roomId);
  if (!state) return;
  io.to(roomId).emit("room-status", { status: roomLiveStatus(state), reason: reason ?? null });
}

function updateViewerCountAndBroadcast(io: Server, roomId: string) {
  const state = roomStates.get(roomId);
  if (!state) return;
  const count = [...state.peers.values()].filter((p) => p.role === "viewer").length;
  setViewerCount(roomId, count);
  io.to(roomId).emit("viewer-count", { count });
}

function endRoom(io: Server, roomId: string, reason: EndReason, paused: boolean) {
  const state = roomStates.get(roomId);
  if (!state) return;
  state.ended = !paused;
  state.paused = paused;
  state.audioProducer?.close();
  state.videoProducer?.close();
  state.audioProducer = null;
  state.videoProducer = null;
  state.streamerSocketId = null;

  for (const peer of state.peers.values()) {
    if (peer.role === "viewer") peer.socket.emit("stream-ended", { reason });
  }

  setRoomEnded(roomId, paused);
  updateViewerCountAndBroadcast(io, roomId);
  pushRoomStatus(io, roomId, reason);

  logger.info({ roomId, reason, paused }, "room ended");
}

async function createTransport(router: Router): Promise<WebRtcTransport> {
  const transport = await router.createWebRtcTransport({
    listenInfos: [
      {
        protocol: "udp",
        ip: env.LISTEN_IP,
        announcedAddress: env.ANNOUNCED_IP
      },
      {
        protocol: "tcp",
        ip: env.LISTEN_IP,
        announcedAddress: env.ANNOUNCED_IP
      }
    ],
    enableUdp: true,
    enableTcp: true,
    preferUdp: true
  });

  transport.on("dtlsstatechange", (state: string) => {
    if (state === "closed") transport.close();
  });

  return transport;
}

function assertPeer(socket: Socket, roomState: RoomState) {
  const peer = roomState.peers.get(socket.id);
  if (!peer) throw new Error("PEER_NOT_FOUND");
  return peer;
}

function transportParams(transport: WebRtcTransport) {
  return {
    id: transport.id,
    iceParameters: transport.iceParameters,
    iceCandidates: transport.iceCandidates,
    dtlsParameters: transport.dtlsParameters
  };
}

export async function initMediaService(io: Server) {
  await createWorker();

  io.use(async (socket, next) => {
    try {
      const accessKey = String(socket.handshake.auth?.accessKey ?? "");
      if (!accessKey) return next(new Error("MISSING_ACCESS_KEY"));
      const session = getAccessSession(accessKey);
      if (!session) return next(new Error("ACCESS_INVALID"));

      const room = getRoom(session.roomId);
      if (!room) return next(new Error("ROOM_NOT_FOUND"));

      socket.data.session = session;
      addAccessSocket(accessKey, socket.id);
      return next();
    } catch (error) {
      return next(error as Error);
    }
  });

  io.on("connection", async (socket) => {
    const session = socket.data.session as ReturnType<typeof getAccessSession>;
    if (!session) {
      socket.disconnect(true);
      return;
    }

    const roomState = await ensureRoomState(session.roomId);

    if (session.role === "streamer" && roomState.streamerSocketId && roomState.streamerSocketId !== socket.id) {
      socket.emit("room-error", { message: "已有主播在线" });
      socket.disconnect(true);
      return;
    }

    if (session.role === "viewer") {
      const viewerCount = [...roomState.peers.values()].filter((p) => p.role === "viewer").length;
      if (viewerCount >= session.maxViewers) {
        socket.emit("room-error", { message: "观看人数已满" });
        socket.disconnect(true);
        return;
      }
    }

    const peer: PeerState = {
      socket,
      accessKey: session.accessKey,
      roomId: session.roomId,
      role: session.role,
      transports: new Map(),
      producers: new Map(),
      consumers: new Map()
    };

    roomState.peers.set(socket.id, peer);
    if (session.role === "streamer") {
      roomState.streamerSocketId = socket.id;
      roomState.ended = false;
      roomState.paused = false;
      logger.info({ roomId: session.roomId }, "streamer connected");
    }

    socket.join(session.roomId);
    updateViewerCountAndBroadcast(io, session.roomId);
    pushRoomStatus(io, session.roomId);

    socket.emit("session-ready", {
      roomId: session.roomId,
      streamerName: session.streamerName,
      role: session.role,
      status: roomLiveStatus(roomState)
    });

    socket.on("get-router-rtp-capabilities", (cb) => {
      cb(roomState.router.rtpCapabilities);
    });

    socket.on("create-webrtc-transport", async (_: { direction: "send" | "recv" }, cb) => {
      try {
        const transport = await createTransport(roomState.router);
        const currentPeer = assertPeer(socket, roomState);
        currentPeer.transports.set(transport.id, transport);
        cb({ ok: true, params: transportParams(transport) });
      } catch (error) {
        cb({ ok: false, error: (error as Error).message });
      }
    });

    socket.on(
      "connect-webrtc-transport",
      async ({ transportId, dtlsParameters }: { transportId: string; dtlsParameters: DtlsParameters }, cb) => {
        try {
          const currentPeer = assertPeer(socket, roomState);
          const transport = currentPeer.transports.get(transportId);
          if (!transport) throw new Error("TRANSPORT_NOT_FOUND");
          await transport.connect({ dtlsParameters });
          cb({ ok: true });
        } catch (error) {
          cb({ ok: false, error: (error as Error).message });
        }
      }
    );

    socket.on(
      "produce",
      async (
        {
          transportId,
          kind,
          rtpParameters
        }: {
          transportId: string;
          kind: MediaKind;
          rtpParameters: RtpParameters;
        },
        cb
      ) => {
        try {
          const currentPeer = assertPeer(socket, roomState);
          if (currentPeer.role !== "streamer") throw new Error("ONLY_STREAMER_CAN_PRODUCE");
          const transport = currentPeer.transports.get(transportId);
          if (!transport) throw new Error("TRANSPORT_NOT_FOUND");
          const producer = await transport.produce({ kind, rtpParameters });
          currentPeer.producers.set(producer.id, producer);

          if (kind === "audio") roomState.audioProducer = producer;
          if (kind === "video") roomState.videoProducer = producer;

          setRoomLive(session.roomId);
          roomState.ended = false;
          roomState.paused = false;
          pushRoomStatus(io, session.roomId);

          producer.on("transportclose", () => {
            currentPeer.producers.delete(producer.id);
          });

          producer.on("close", () => {
            if (roomState.audioProducer?.id === producer.id) roomState.audioProducer = null;
            if (roomState.videoProducer?.id === producer.id) roomState.videoProducer = null;
            if (!roomState.audioProducer && !roomState.videoProducer) {
              endRoom(io, session.roomId, "ended", false);
            }
          });

          io.to(session.roomId).emit("stream-available", { kind });
          cb({ ok: true, id: producer.id });
        } catch (error) {
          cb({ ok: false, error: (error as Error).message });
        }
      }
    );

    socket.on(
      "consume",
      async ({ transportId, rtpCapabilities }: { transportId: string; rtpCapabilities: RtpCapabilities }, cb) => {
        try {
          const currentPeer = assertPeer(socket, roomState);
          if (currentPeer.role !== "viewer") throw new Error("ONLY_VIEWER_CAN_CONSUME");
          const transport = currentPeer.transports.get(transportId);
          if (!transport) throw new Error("TRANSPORT_NOT_FOUND");

          const results: Array<{
            id: string;
            producerId: string;
            kind: MediaKind;
            rtpParameters: RtpParameters;
          }> = [];

          const producers = [roomState.videoProducer, roomState.audioProducer].filter(Boolean) as Producer[];
          for (const producer of producers) {
            if (!roomState.router.canConsume({ producerId: producer.id, rtpCapabilities })) continue;
            const consumer = await transport.consume({
              producerId: producer.id,
              rtpCapabilities,
              paused: true
            });
            currentPeer.consumers.set(consumer.id, consumer);

            consumer.on("transportclose", () => {
              currentPeer.consumers.delete(consumer.id);
            });

            consumer.on("producerclose", () => {
              currentPeer.consumers.delete(consumer.id);
              socket.emit("stream-ended", { reason: "ended" });
            });

            results.push({
              id: consumer.id,
              producerId: producer.id,
              kind: consumer.kind,
              rtpParameters: consumer.rtpParameters
            });
          }

          cb({ ok: true, consumers: results });
        } catch (error) {
          cb({ ok: false, error: (error as Error).message });
        }
      }
    );

    socket.on("resume-consumer", async ({ consumerId }: { consumerId: string }, cb) => {
      try {
        const currentPeer = assertPeer(socket, roomState);
        const consumer = currentPeer.consumers.get(consumerId);
        if (!consumer) throw new Error("CONSUMER_NOT_FOUND");
        await consumer.resume();
        cb({ ok: true });
      } catch (error) {
        cb({ ok: false, error: (error as Error).message });
      }
    });

    socket.on("end-stream", () => {
      if (session.role !== "streamer") return;
      endRoom(io, session.roomId, "ended", false);
    });

    socket.on("disconnect", () => {
      const state = roomStates.get(session.roomId);
      if (!state) {
        removeAccessSocket(socket.id);
        return;
      }
      const leavingPeer = state.peers.get(socket.id);
      if (!leavingPeer) {
        removeAccessSocket(socket.id);
        return;
      }

      closePeerResources(leavingPeer);
      state.peers.delete(socket.id);

      if (leavingPeer.role === "streamer") {
        state.streamerSocketId = null;
        endRoom(io, session.roomId, "streamer_left", false);
      } else {
        updateViewerCountAndBroadcast(io, session.roomId);
      }

      removeAccessSocket(socket.id);
      if (!state.peers.size) cleanupRoomState(session.roomId);
      logger.info({ roomId: session.roomId, role: leavingPeer.role }, "peer disconnected");
    });
  });

  return {
    disconnectAccessKeys(accessKeys: string[], reason: EndReason = "revoked") {
      for (const key of accessKeys) {
        const socketIds = accessToSocket.get(key);
        if (!socketIds) continue;
        for (const socketId of socketIds) {
          const socket = io.sockets.sockets.get(socketId);
          if (socket) {
            socket.emit("stream-ended", { reason });
            socket.disconnect(true);
          }
        }
      }
    },
    pauseRoom(roomId: string) {
      const state = roomStates.get(roomId);
      if (state) {
        endRoom(io, roomId, "paused", true);
      } else {
        setRoomEnded(roomId, true);
      }
    },
    endRoomForDelete(roomId: string) {
      const state = roomStates.get(roomId);
      if (!state) return;
      endRoom(io, roomId, "ended", false);
      for (const peer of state.peers.values()) {
        peer.socket.emit("stream-ended", { reason: "revoked" });
        peer.socket.disconnect(true);
      }
      cleanupRoomState(roomId);
    }
  };
}
