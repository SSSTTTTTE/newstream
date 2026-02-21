import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, errorText } from "../api/client";

interface Room {
  roomId: string;
  streamerName: string;
  streamerOnline: number;
  viewerCount: number;
  paused: number;
  startedAt: string | null;
  endedAt: string | null;
  createdAt: string;
  statusText: string;
  streamerToken: string | null;
  streamerUrl: string | null;
  latestViewerToken: string | null;
  latestViewerUrl: string | null;
}

interface TokenItem {
  token: string;
  role: "streamer" | "viewer";
  roomId: string;
  createdAt: string;
  usedAt: string | null;
  revokedAt: string | null;
  maxViewers: number | null;
}

export function AdminDashboardPage() {
  const navigate = useNavigate();
  const [rooms, setRooms] = useState<Room[]>([]);
  const [tokens, setTokens] = useState<TokenItem[]>([]);
  const [selectedRoomId, setSelectedRoomId] = useState<string>("");
  const [streamerName, setStreamerName] = useState("");
  const [maxViewers, setMaxViewers] = useState(10);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function checkSession() {
    try {
      await api("/api/admin/me");
    } catch {
      navigate("/admin/login");
    }
  }

  async function loadRooms() {
    const data = await api<{ rooms: Room[] }>("/api/admin/rooms");
    setRooms(data.rooms);
  }

  async function loadTokens(roomId: string) {
    const data = await api<{ tokens: TokenItem[] }>(`/api/admin/rooms/${roomId}/tokens`);
    setTokens(data.tokens);
  }

  useEffect(() => {
    checkSession();
    loadRooms();
    const timer = window.setInterval(loadRooms, 3000);
    return () => window.clearInterval(timer);
  }, []);

  async function createStreamerLink() {
    setError("");
    setMessage("");
    try {
      const data = await api<{ url: string; roomId: string }>("/api/admin/streamers", {
        method: "POST",
        body: JSON.stringify({ streamerName })
      });
      setMessage(`主播链接已创建: ${data.url}`);
      setStreamerName("");
      await loadRooms();
    } catch (err) {
      setError(errorText((err as Error).message));
    }
  }

  async function createViewerLink(roomId: string) {
    setError("");
    setMessage("");
    try {
      const data = await api<{ url: string }>(`/api/admin/rooms/${roomId}/viewer-links`, {
        method: "POST",
        body: JSON.stringify({ maxViewers })
      });
      setMessage(`观众链接已创建: ${data.url}`);
      await loadTokens(roomId);
    } catch (err) {
      setError(errorText((err as Error).message));
    }
  }

  async function revoke(token: string) {
    await api(`/api/admin/tokens/${token}/revoke`, { method: "POST" });
    if (selectedRoomId) await loadTokens(selectedRoomId);
    await loadRooms();
  }

  async function deleteRoom(roomId: string) {
    await api(`/api/admin/rooms/${roomId}`, { method: "DELETE" });
    if (selectedRoomId === roomId) {
      setSelectedRoomId("");
      setTokens([]);
    }
    setMessage("主播记录已删除");
    setError("");
    await loadRooms();
  }

  async function deleteToken(token: string) {
    await api(`/api/admin/tokens/${token}`, { method: "DELETE" });
    setMessage("链接记录已删除");
    setError("");
    if (selectedRoomId) await loadTokens(selectedRoomId);
    await loadRooms();
  }

  async function pause(roomId: string) {
    try {
      await api(`/api/admin/rooms/${roomId}/pause`, { method: "POST" });
      setMessage("主播已暂停");
      setError("");
    } catch (err) {
      setError(errorText((err as Error).message));
    }
    await loadRooms();
  }

  async function logout() {
    await api("/api/admin/logout", { method: "POST" });
    navigate("/admin/login");
  }

  function buildLink(t: TokenItem) {
    const base = window.location.origin;
    return t.role === "streamer" ? `${base}/stream/${t.token}` : `${base}/watch/${t.token}`;
  }

  async function copyText(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      setMessage(`${label}已复制`);
      setError("");
    } catch {
      setError("复制失败，请检查浏览器权限");
    }
  }

  function roomStatusTone(statusText: string) {
    if (statusText.includes("直播中")) return "status-live";
    if (statusText.includes("暂停")) return "status-paused";
    if (statusText.includes("结束")) return "status-ended";
    return "status-idle";
  }

  const liveCount = rooms.filter((room) => room.statusText.includes("直播中")).length;
  const pausedCount = rooms.filter((room) => room.statusText.includes("暂停")).length;
  const totalViewers = rooms.reduce((sum, room) => sum + room.viewerCount, 0);

  return (
    <div className="page terminal-shell">
      <div className="topbar terminal-topbar">
        <div>
          <h1>直播管理后台</h1>
          <p className="notice terminal-subtitle">$ realtime-admin --room-watch --token-manage</p>
        </div>
        <div className="top-actions">
          <span className="chip">$ rooms</span>
          <span className="chip">$ links</span>
          <span className="chip">$ monitor</span>
          <button className="ghost" onClick={logout}>退出</button>
        </div>
      </div>

      <section className="card hero-card terminal-window">
        <div className="window-bar">
          <div className="window-left">
            <span className="dot dot-red" />
            <span className="dot dot-amber" />
            <span className="dot dot-green" />
            <span className="window-title">dashboard.mdx</span>
          </div>
          <div className="window-tags">
            <span className="window-tag">$ monitor</span>
            <span className="window-tag">$ realtime</span>
          </div>
        </div>
        <p className="hero-command">
          <span className="prompt">$</span> watch rooms --status --viewers --refresh=3s
        </p>
        <p className="hero-note">链接均可展开复制；长链接已自动换行，不会穿透容器。</p>
      </section>

      <section className="stats-grid">
        <article className="card stat-card">
          <p className="stat-label">房间总数</p>
          <p className="stat-value">{rooms.length}</p>
        </article>
        <article className="card stat-card">
          <p className="stat-label">直播中</p>
          <p className="stat-value status-live-text">{liveCount}</p>
        </article>
        <article className="card stat-card">
          <p className="stat-label">已暂停</p>
          <p className="stat-value status-paused-text">{pausedCount}</p>
        </article>
        <article className="card stat-card">
          <p className="stat-label">在线观众</p>
          <p className="stat-value">{totalViewers}</p>
        </article>
      </section>

      <div className="grid-2">
        <section className="card terminal-window">
          <div className="window-bar">
            <div className="window-left">
              <span className="dot dot-red" />
              <span className="dot dot-amber" />
              <span className="dot dot-green" />
              <span className="window-title">create-streamer.sh</span>
            </div>
            <div className="window-tags">
              <span className="window-tag">$ create</span>
            </div>
          </div>
          <h2>&gt; 创建主播开播链接</h2>
          <div className="row">
            <input
              placeholder="主播名称"
              value={streamerName}
              onChange={(e) => setStreamerName(e.target.value)}
            />
            <button onClick={createStreamerLink} disabled={!streamerName.trim()}>
              创建
            </button>
          </div>
        </section>

        <section className="card terminal-window">
          <div className="window-bar">
            <div className="window-left">
              <span className="dot dot-red" />
              <span className="dot dot-amber" />
              <span className="dot dot-green" />
              <span className="window-title">create-viewer.sh</span>
            </div>
            <div className="window-tags">
              <span className="window-tag">$ invite</span>
            </div>
          </div>
          <h2>&gt; 创建观众链接</h2>
          <div className="row">
            <select value={selectedRoomId} onChange={(e) => setSelectedRoomId(e.target.value)}>
              <option value="">选择房间</option>
              {rooms.map((room) => (
                <option key={room.roomId} value={room.roomId}>
                  {room.streamerName} ({room.roomId})
                </option>
              ))}
            </select>
            <input
              type="number"
              min={1}
              max={50}
              value={maxViewers}
              onChange={(e) => setMaxViewers(Number(e.target.value))}
            />
            <button onClick={() => selectedRoomId && createViewerLink(selectedRoomId)} disabled={!selectedRoomId}>
              创建
            </button>
          </div>
        </section>
      </div>

      {message ? <p className="ok feedback">{message}</p> : null}
      {error ? <p className="error feedback">{error}</p> : null}

      <section className="card terminal-window">
        <div className="window-bar">
          <div className="window-left">
            <span className="dot dot-red" />
            <span className="dot dot-amber" />
            <span className="dot dot-green" />
            <span className="window-title">rooms.table</span>
          </div>
          <div className="window-tags">
            <span className="window-tag">$ status</span>
            <span className="window-tag">$ ops</span>
          </div>
        </div>
        <h2>&gt; 主播列表与状态</h2>
        <div className="table-wrap">
          <table>
          <thead>
            <tr>
              <th>主播</th>
              <th>房间号</th>
              <th>状态</th>
              <th>观众</th>
              <th>链接</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {rooms.map((room) => (
              <tr key={room.roomId}>
                <td data-label="主播">{room.streamerName}</td>
                <td data-label="房间号" className="mono">{room.roomId}</td>
                <td data-label="状态">
                  <div className="status-stack">
                    <span className={`status-pill ${roomStatusTone(room.statusText)}`}>{room.statusText}</span>
                    <span className={`mini-pill ${room.streamerOnline ? "mini-live" : "mini-offline"}`}>
                      {room.streamerOnline ? "在线" : "离线"}
                    </span>
                  </div>
                </td>
                <td data-label="观众"><span className="mini-pill mini-viewers">{room.viewerCount}</span></td>
                <td data-label="链接">
                  <details className="link-details">
                    <summary>展开链接</summary>
                    <div className="link-line">
                      <strong>直播链接</strong>
                      <textarea readOnly value={room.streamerUrl ?? ""} />
                      <button className="ghost" disabled={!room.streamerUrl} onClick={() => room.streamerUrl && copyText(room.streamerUrl, "直播链接")}>
                        复制直播链接
                      </button>
                    </div>
                    <div className="link-line">
                      <strong>观众链接</strong>
                      <textarea readOnly value={room.latestViewerUrl ?? ""} />
                      <div className="row">
                        <button className="ghost" disabled={!room.latestViewerUrl} onClick={() => room.latestViewerUrl && copyText(room.latestViewerUrl, "观众链接")}>
                          复制观众链接
                        </button>
                        <button className="ghost" onClick={() => createViewerLink(room.roomId)}>
                          生成新观众链接
                        </button>
                      </div>
                    </div>
                  </details>
                </td>
                <td data-label="操作" className="table-actions">
                  <button className="ghost" onClick={() => { setSelectedRoomId(room.roomId); loadTokens(room.roomId); }}>
                    查看链接
                  </button>
                  <button className="danger" onClick={() => pause(room.roomId)}>
                    暂停主播
                  </button>
                  <button className="danger" onClick={() => deleteRoom(room.roomId)}>
                    删除主播
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
          </table>
        </div>
      </section>

      <section className="card terminal-window">
        <div className="window-bar">
          <div className="window-left">
            <span className="dot dot-red" />
            <span className="dot dot-amber" />
            <span className="dot dot-green" />
            <span className="window-title">tokens.table</span>
          </div>
          <div className="window-tags">
            <span className="window-tag">$ revoke</span>
            <span className="window-tag">$ cleanup</span>
          </div>
        </div>
        <h2>&gt; 链接列表（可撤销）</h2>
        {!selectedRoomId ? <p>先在上方选择房间并点击“查看链接”。</p> : null}
        {selectedRoomId && (
          <div className="table-wrap">
            <table>
            <thead>
              <tr>
                <th>Token</th>
                <th>完整链接</th>
                <th>角色</th>
                <th>usedAt</th>
                <th>revokedAt</th>
                <th>maxViewers</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {tokens.map((t) => (
                <tr key={t.token}>
                  <td data-label="Token" className="mono break-all">{t.token}</td>
                  <td data-label="完整链接" className="mono break-all">{buildLink(t)}</td>
                  <td data-label="角色"><span className="mini-pill mini-role">{t.role}</span></td>
                  <td data-label="usedAt">{t.usedAt ?? "-"}</td>
                  <td data-label="revokedAt">{t.revokedAt ?? "-"}</td>
                  <td data-label="maxViewers">{t.maxViewers ?? "-"}</td>
                  <td data-label="操作" className="table-actions">
                    <button className="ghost" onClick={() => copyText(buildLink(t), "链接")}>
                      复制链接
                    </button>
                    <button className="ghost" onClick={() => copyText(t.token, "Token")}>
                      复制Token
                    </button>
                    <button className="danger" onClick={() => revoke(t.token)}>Revoke</button>
                    <button className="danger" onClick={() => deleteToken(t.token)}>删除</button>
                  </td>
                </tr>
              ))}
            </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
