import { useEffect, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import * as mediasoupClient from "mediasoup-client";
import type { Device } from "mediasoup-client";
import { io, Socket } from "socket.io-client";
import { api, errorText } from "../api/client";

type ConnState = "连接中" | "已连接" | "已断开";

async function emitAck<T>(socket: Socket, event: string, payload?: unknown): Promise<T> {
  return new Promise((resolve, reject) => {
    socket.emit(event, payload, (result: { ok?: boolean; error?: string } & T) => {
      if (result?.ok === false) reject(new Error(result.error ?? "SIGNAL_FAILED"));
      else resolve(result);
    });
  });
}

export function ViewerPage() {
  const { token = "" } = useParams();
  const [streamerName, setStreamerName] = useState("");
  const [roomId, setRoomId] = useState("");
  const [status, setStatus] = useState("等待直播");
  const [connState, setConnState] = useState<ConnState>("连接中");
  const [message, setMessage] = useState("");

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const socketRef = useRef<Socket | null>(null);
  const deviceRef = useRef<Device | null>(null);
  const recvTransportRef = useRef<mediasoupClient.types.Transport | null>(null);
  const mediaStreamRef = useRef<MediaStream>(new MediaStream());

  useEffect(() => {
    let mounted = true;

    async function init() {
      try {
        const result = await api<{
          accessKey: string;
          roomId: string;
          streamerName: string;
        }>("/api/public/consume", {
          method: "POST",
          body: JSON.stringify({ token, role: "viewer" })
        });

        if (!mounted) return;
        setStreamerName(result.streamerName);
        setRoomId(result.roomId);

        const socket = io({ auth: { accessKey: result.accessKey } });
        socketRef.current = socket;

        socket.on("connect", () => setConnState("已连接"));
        socket.on("disconnect", () => setConnState("已断开"));
        socket.on("session-ready", ({ status: s }) => {
          if (s === "live") setStatus("直播中");
          if (s === "offline") setStatus("主播未开播");
          if (s === "paused") setStatus("直播已暂停");
        });
        socket.on("room-status", ({ status: s, reason }) => {
          if (s === "live") {
            setStatus("直播中");
            consumeIfReady();
          }
          if (s === "paused") {
            setStatus("直播已暂停");
            setMessage("主播已被管理员暂停");
          }
          if (s === "ended" || s === "offline") {
            setStatus("直播已结束");
            if (reason) setMessage(`原因: ${reason}`);
          }
        });
        socket.on("stream-available", () => {
          consumeIfReady();
        });
        socket.on("stream-ended", ({ reason }) => {
          setStatus("直播已结束/被暂停");
          setMessage(reason === "paused" ? "直播已被暂停" : "直播已结束");
        });
        socket.on("room-error", ({ message: msg }) => setMessage(msg));

        await setupDeviceAndTransport(socket);
        await consumeIfReady();
      } catch (err) {
        const msg = errorText((err as Error).message);
        setMessage(msg);
        setConnState("已断开");
      }
    }

    init();

    return () => {
      mounted = false;
      recvTransportRef.current?.close();
      socketRef.current?.disconnect();
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
    };
  }, [token]);

  async function setupDeviceAndTransport(socket: Socket) {
    const routerRtpCapabilities = await new Promise<mediasoupClient.types.RtpCapabilities>((resolve) => {
      socket.emit("get-router-rtp-capabilities", (caps: mediasoupClient.types.RtpCapabilities) => resolve(caps));
    });

    const device = new mediasoupClient.Device();
    await device.load({ routerRtpCapabilities });
    deviceRef.current = device;

    const transportResult = await emitAck<{ params: mediasoupClient.types.TransportOptions }>(
      socket,
      "create-webrtc-transport",
      { direction: "recv" }
    );

    const recvTransport = device.createRecvTransport(transportResult.params);
    recvTransportRef.current = recvTransport;

    recvTransport.on("connect", ({ dtlsParameters }, callback, errback) => {
      emitAck(socket, "connect-webrtc-transport", {
        transportId: recvTransport.id,
        dtlsParameters
      })
        .then(() => callback())
        .catch(errback);
    });
  }

  async function consumeIfReady() {
    const socket = socketRef.current;
    const device = deviceRef.current;
    const recvTransport = recvTransportRef.current;
    if (!socket || !device || !recvTransport) return;

    try {
      const result = await emitAck<{
        consumers: Array<{
          id: string;
          producerId: string;
          kind: mediasoupClient.types.MediaKind;
          rtpParameters: mediasoupClient.types.RtpParameters;
        }>;
      }>(socket, "consume", {
        transportId: recvTransport.id,
        rtpCapabilities: device.rtpCapabilities
      });

      for (const params of result.consumers) {
        if (mediaStreamRef.current.getTracks().some((track) => track.kind === params.kind)) continue;

        const consumer = await recvTransport.consume({
          id: params.id,
          producerId: params.producerId,
          kind: params.kind,
          rtpParameters: params.rtpParameters
        });

        mediaStreamRef.current.addTrack(consumer.track);
        await emitAck(socket, "resume-consumer", { consumerId: consumer.id });
      }

      if (videoRef.current) {
        videoRef.current.srcObject = mediaStreamRef.current;
      }
      if (mediaStreamRef.current.getVideoTracks().length > 0) {
        setStatus("直播中");
      }
    } catch {
      // still waiting for stream
    }
  }

  async function startPlayback() {
    try {
      await videoRef.current?.play();
      setMessage("");
    } catch {
      setMessage("浏览器阻止自动播放，请再次点击开始播放");
    }
  }

  function streamStatusTone(value: string) {
    if (value.includes("直播中")) return "status-live";
    if (value.includes("暂停")) return "status-paused";
    if (value.includes("结束")) return "status-ended";
    return "status-idle";
  }

  function connTone(value: ConnState) {
    if (value === "已连接") return "status-live";
    if (value === "连接中") return "status-idle";
    return "status-ended";
  }

  return (
    <div className="page centered terminal-shell">
      <div className="card viewer terminal-window">
        <div className="window-bar">
          <div className="window-left">
            <span className="dot dot-red" />
            <span className="dot dot-amber" />
            <span className="dot dot-green" />
            <span className="window-title">watch-client.ts</span>
          </div>
          <div className="window-tags">
            <span className="window-tag">$ watch</span>
            <span className="window-tag">$ playback</span>
          </div>
        </div>
        <h1>观看直播</h1>
        <p className="notice terminal-subtitle">$ watch stream --autoplay --status</p>
        <div className="status-grid">
          <div className="metric-block">
            <p className="metric-label">主播</p>
            <span className="mini-pill mini-role">{streamerName || "-"}</span>
          </div>
          <div className="metric-block">
            <p className="metric-label">房间号</p>
            <span className="mini-pill mini-role mono">{roomId || "-"}</span>
          </div>
          <div className="metric-block">
            <p className="metric-label">直播状态</p>
            <span className={`status-pill ${streamStatusTone(status)}`}>{status}</span>
          </div>
          <div className="metric-block">
            <p className="metric-label">连接状态</p>
            <span className={`status-pill ${connTone(connState)}`}>{connState}</span>
          </div>
        </div>

        <video ref={videoRef} autoPlay playsInline controls />

        <div className="row">
          <button onClick={startPlayback}>点击开始播放</button>
        </div>

        {message ? <p className="notice">{message}</p> : null}
      </div>
    </div>
  );
}
