import { useEffect, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import * as mediasoupClient from "mediasoup-client";
import type { Device } from "mediasoup-client";
import { io, Socket } from "socket.io-client";
import { api, errorText } from "../api/client";

type ConnState = "idle" | "connecting" | "connected" | "disconnected";

async function emitAck<T>(socket: Socket, event: string, payload?: unknown): Promise<T> {
  return new Promise((resolve, reject) => {
    socket.emit(event, payload, (result: { ok?: boolean; error?: string } & T) => {
      if (result?.ok === false) {
        reject(new Error(result.error ?? "SIGNAL_FAILED"));
      } else {
        resolve(result);
      }
    });
  });
}

export function StreamerPage() {
  const { token = "" } = useParams();
  const [status, setStatus] = useState("待开播");
  const [viewerCount, setViewerCount] = useState(0);
  const [message, setMessage] = useState("");
  const [conn, setConn] = useState<ConnState>("idle");
  const [canStart, setCanStart] = useState(false);
  const [quality, setQuality] = useState<"720p" | "1080p" | "source">("1080p");
  const [fps, setFps] = useState<30 | 60 | 120>(60);
  const [uploadMbps, setUploadMbps] = useState(0);
  const [actualOutput, setActualOutput] = useState("待开播");

  const socketRef = useRef<Socket | null>(null);
  const deviceRef = useRef<Device | null>(null);
  const sendTransportRef = useRef<mediasoupClient.types.Transport | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const previewRef = useRef<HTMLVideoElement | null>(null);
  const videoProducerRef = useRef<mediasoupClient.types.Producer | null>(null);
  const audioProducerRef = useRef<mediasoupClient.types.Producer | null>(null);
  const uploadTimerRef = useRef<number | null>(null);

  useEffect(() => {
    let mounted = true;

    async function init() {
      try {
        const result = await api<{
          accessKey: string;
          streamerName: string;
        }>("/api/public/consume", {
          method: "POST",
          body: JSON.stringify({ token, role: "streamer" })
        });

        if (!mounted) return;
        setCanStart(true);
        setStatus(`主播 ${result.streamerName}`);

        const socket = io({
          auth: { accessKey: result.accessKey }
        });
        socketRef.current = socket;
        setConn("connecting");

        socket.on("connect", () => setConn("connected"));
        socket.on("disconnect", () => setConn("disconnected"));
        socket.on("viewer-count", ({ count }) => setViewerCount(count));
        socket.on("stream-ended", ({ reason }) => {
          setMessage(reason === "paused" ? "直播已被暂停" : "直播已结束");
          setStatus("已结束");
        });
        socket.on("room-status", ({ status: s }) => {
          if (s === "live") setStatus("直播中");
          if (s === "paused") {
            setStatus("被暂停");
            setMessage("直播已被暂停");
          }
        });
        socket.on("room-error", ({ message: msg }) => {
          setMessage(msg);
        });
      } catch (err) {
        const msg = errorText((err as Error).message);
        setMessage(msg);
        setCanStart(false);
      }
    }

    init();

    return () => {
      mounted = false;
      if (uploadTimerRef.current) window.clearInterval(uploadTimerRef.current);
      streamRef.current?.getTracks().forEach((t) => t.stop());
      socketRef.current?.disconnect();
    };
  }, [token]);

  function getVideoConstraints() {
    const frameRate = { ideal: fps, max: fps };
    if (quality === "source") {
      return { frameRate };
    }
    if (quality === "720p") {
      return {
        width: { ideal: 1280, max: 1280 },
        height: { ideal: 720, max: 720 },
        frameRate
      };
    }
    return {
      width: { ideal: 1920, max: 1920 },
      height: { ideal: 1080, max: 1080 },
      frameRate
    };
  }

  function updateActualOutput(track: MediaStreamTrack) {
    const settings = track.getSettings();
    const w = settings.width ?? "-";
    const h = settings.height ?? "-";
    const realFps = settings.frameRate ? Math.round(settings.frameRate) : "-";
    setActualOutput(`${w}x${h} @ ${realFps}fps`);
  }

  function startUploadMonitor() {
    if (uploadTimerRef.current) window.clearInterval(uploadTimerRef.current);
    let lastBytes = 0;
    let lastTs = 0;

    uploadTimerRef.current = window.setInterval(async () => {
      const producers = [videoProducerRef.current, audioProducerRef.current].filter(Boolean) as mediasoupClient.types.Producer[];
      if (!producers.length) {
        setUploadMbps(0);
        return;
      }

      let bytes = 0;
      const now = Date.now();
      for (const producer of producers) {
        const sender = (producer as any).rtpSender as RTCRtpSender | undefined;
        if (!sender) continue;
        const stats = await sender.getStats();
        stats.forEach((report: any) => {
          if (report.type === "outbound-rtp" && !report.isRemote) {
            bytes += report.bytesSent ?? 0;
          }
        });
      }

      if (lastTs > 0 && bytes >= lastBytes) {
        const bps = ((bytes - lastBytes) * 8) / ((now - lastTs) / 1000);
        setUploadMbps(Number((bps / 1_000_000).toFixed(2)));
      }

      lastBytes = bytes;
      lastTs = now;
    }, 1000);
  }

  async function startShare() {
    const socket = socketRef.current;
    if (!socket) return;

    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: getVideoConstraints(),
        audio: true
      });
      streamRef.current = displayStream;
      if (previewRef.current) previewRef.current.srcObject = displayStream;

      const routerRtpCapabilities = await new Promise<mediasoupClient.types.RtpCapabilities>((resolve) => {
        socket.emit("get-router-rtp-capabilities", (caps: mediasoupClient.types.RtpCapabilities) => resolve(caps));
      });

      const device = new mediasoupClient.Device();
      await device.load({ routerRtpCapabilities });
      deviceRef.current = device;

      const transportResult = await emitAck<{ params: mediasoupClient.types.TransportOptions }>(
        socket,
        "create-webrtc-transport",
        { direction: "send" }
      );

      const sendTransport = device.createSendTransport(transportResult.params);
      sendTransportRef.current = sendTransport;

      sendTransport.on("connect", ({ dtlsParameters }, callback, errback) => {
        emitAck(socket, "connect-webrtc-transport", {
          transportId: sendTransport.id,
          dtlsParameters
        })
          .then(() => callback())
          .catch(errback);
      });

      sendTransport.on("produce", ({ kind, rtpParameters }, callback, errback) => {
        emitAck<{ id: string }>(socket, "produce", {
          transportId: sendTransport.id,
          kind,
          rtpParameters
        })
          .then((res) => callback({ id: res.id }))
          .catch(errback);
      });

      const videoTrack = displayStream.getVideoTracks()[0];
      const audioTrack = displayStream.getAudioTracks()[0];

      const videoProducer = await sendTransport.produce({ track: videoTrack });
      videoProducerRef.current = videoProducer;
      if (audioTrack) {
        const audioProducer = await sendTransport.produce({ track: audioTrack });
        audioProducerRef.current = audioProducer;
      }

      videoTrack.onended = () => {
        endStream();
      };

      updateActualOutput(videoTrack);
      startUploadMonitor();

      setStatus("直播中");
      setMessage("已开始共享");
    } catch (err) {
      setMessage(`开播失败: ${(err as Error).message}`);
    }
  }

  function endStream() {
    socketRef.current?.emit("end-stream");
    streamRef.current?.getTracks().forEach((t) => t.stop());
    sendTransportRef.current?.close();
    videoProducerRef.current = null;
    audioProducerRef.current = null;
    if (uploadTimerRef.current) window.clearInterval(uploadTimerRef.current);
    setUploadMbps(0);
    setStatus("已结束");
    setMessage("你已结束直播");
  }

  async function applyLiveSettings() {
    const videoTrack = streamRef.current?.getVideoTracks()[0];
    if (!videoTrack) {
      setMessage("尚未开播，参数会在下次开播生效");
      return;
    }
    try {
      await videoTrack.applyConstraints(getVideoConstraints());
      updateActualOutput(videoTrack);
      setMessage("清晰度/帧率已应用到当前直播");
    } catch (error) {
      setMessage(`应用参数失败: ${(error as Error).message}`);
    }
  }

  function streamStatusTone(value: string) {
    if (value.includes("直播中")) return "status-live";
    if (value.includes("暂停")) return "status-paused";
    if (value.includes("结束")) return "status-ended";
    return "status-idle";
  }

  function connTone(value: ConnState) {
    if (value === "connected") return "status-live";
    if (value === "connecting") return "status-idle";
    return "status-ended";
  }

  function connLabel(value: ConnState) {
    if (value === "connected") return "已连接";
    if (value === "connecting") return "连接中";
    if (value === "disconnected") return "已断开";
    return "待连接";
  }

  return (
    <div className="page centered terminal-shell">
      <div className="card stream-card terminal-window">
        <div className="window-bar">
          <div className="window-left">
            <span className="dot dot-red" />
            <span className="dot dot-amber" />
            <span className="dot dot-green" />
            <span className="window-title">stream-publish.ts</span>
          </div>
          <div className="window-tags">
            <span className="window-tag">$ publish</span>
            <span className="window-tag">$ bitrate</span>
          </div>
        </div>
        <h1>主播开播页</h1>
        <p className="notice terminal-subtitle">$ stream publish --quality --fps --bitrate</p>
        <div className="status-grid">
          <div className="metric-block">
            <p className="metric-label">直播状态</p>
            <span className={`status-pill ${streamStatusTone(status)}`}>{status}</span>
          </div>
          <div className="metric-block">
            <p className="metric-label">连接状态</p>
            <span className={`status-pill ${connTone(conn)}`}>{connLabel(conn)}</span>
          </div>
          <div className="metric-block">
            <p className="metric-label">当前观众</p>
            <span className="mini-pill mini-viewers">{viewerCount}</span>
          </div>
          <div className="metric-block">
            <p className="metric-label">上传速度</p>
            <span className="mini-pill mini-live">{uploadMbps.toFixed(2)} Mbps</span>
          </div>
        </div>
        <div className="stream-controls">
          <label>
            画质
            <select value={quality} onChange={(e) => setQuality(e.target.value as "720p" | "1080p" | "source")}>
              <option value="720p">720p</option>
              <option value="1080p">1080p</option>
              <option value="source">原画</option>
            </select>
          </label>
          <label>
            帧率
            <select value={fps} onChange={(e) => setFps(Number(e.target.value) as 30 | 60 | 120)}>
              <option value={30}>30 fps</option>
              <option value={60}>60 fps</option>
              <option value={120}>120 fps</option>
            </select>
          </label>
          <button className="ghost" onClick={applyLiveSettings}>应用参数</button>
        </div>
        <p className="notice">当前输出：{actualOutput}（默认 1080p 60fps）</p>
        <video ref={previewRef} autoPlay muted playsInline controls={false} />
        {message ? <p className="notice">{message}</p> : null}
        <div className="row">
          <button disabled={!canStart || status === "直播中"} onClick={startShare}>
            开始共享并开播
          </button>
          <button className="danger" onClick={endStream}>
            结束直播
          </button>
        </div>
      </div>
    </div>
  );
}
