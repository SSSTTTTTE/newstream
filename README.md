# Friend Screen Live (MVP)

一个可运行的“小规模朋友间屏幕共享直播”项目。

- 1 主播（浏览器共享屏幕）
- 多观众（默认总上限 10，可按链接配置）
- WebRTC + mediasoup(SFU)
- 管理员后台：创建链接、查看状态、暂停、revoke
- 一次性 token：首次消费后即失效，支持管理员随时 revoke

## 技术栈

- 后端: Node.js + TypeScript + Express + Socket.IO + mediasoup + JSON 持久化
- 前端: React + Vite + TypeScript + mediasoup-client
- 鉴权: 管理员 JWT(httpOnly Cookie)

## 运行环境

- 推荐 Node.js `20.x LTS`（mediasoup 与最新 Node 主版本偶发兼容问题）

## 目录结构

```text
.
├── .env.example
├── .gitignore
├── docker-compose.yml
├── package.json
├── README.md
├── backend
│   ├── Dockerfile
│   ├── package.json
│   ├── tsconfig.json
│   └── src
│       ├── config
│       │   └── env.ts
│       ├── db
│       │   ├── schema.ts
│       │   └── store.ts
│       ├── index.ts
│       ├── services
│       │   ├── accessSessionService.ts
│       │   ├── authService.ts
│       │   ├── httpAuthMiddleware.ts
│       │   ├── mediaService.ts
│       │   └── tokenRoomService.ts
│       ├── types
│       │   ├── express.d.ts
│       │   └── models.ts
│       └── utils
│           ├── ids.ts
│           └── logger.ts
└── frontend
    ├── Dockerfile
    ├── index.html
    ├── nginx.conf
    ├── package.json
    ├── tsconfig.app.json
    ├── tsconfig.json
    ├── vite.config.ts
    └── src
        ├── App.tsx
        ├── api
        │   └── client.ts
        ├── main.tsx
        ├── pages
        │   ├── AdminDashboardPage.tsx
        │   ├── AdminLoginPage.tsx
        │   ├── StreamerPage.tsx
        │   └── ViewerPage.tsx
        └── styles
            └── app.css
```

## WebSocket 信令消息

- `get-router-rtp-capabilities`
- `create-webrtc-transport`
- `connect-webrtc-transport`
- `produce`
- `consume`
- `resume-consumer`
- `end-stream`

服务端推送：

- `session-ready`
- `viewer-count`
- `room-status`
- `stream-available`
- `stream-ended`
- `room-error`

## 环境变量

复制 `.env.example` 为 `.env` 并修改：

- `ADMIN_USERNAME`, `ADMIN_PASSWORD`
- `JWT_SECRET`
- `PUBLIC_BASE_URL`
- `ANNOUNCED_IP`（公网部署必须设置）
- 可选 TURN：`TURN_URL`, `TURN_USERNAME`, `TURN_CREDENTIAL`

## 本地运行

1. 安装依赖

```bash
npm install
```

2. 准备环境变量

```bash
cp .env.example .env
```

3. 启动开发

```bash
npm run dev
```

4. 打开

- 管理后台: `http://localhost:5173/admin/login`
- 主播/观众链接由后台创建

## Docker 运行

1. 准备 `.env`

```bash
cp .env.example .env
```

2. 启动

```bash
docker compose up --build
```

3. 打开

- 前端: `http://localhost:8080`
- 后端健康检查: `http://localhost:3000/health`

## 部署前自检

- 本地或 CI 执行 `npm run test`（API/HTTP 测试）与 `npm run test:e2e`（含浏览器 E2E），确认通过后再上线。详见 `TEST-REPORT.md`。

## 生产部署要点

1. HTTPS 必须开启（WebRTC 推荐 HTTPS/WSS）
2. 反向代理需保留 WebSocket 升级头（`/socket.io/`）
3. 开放 mediasoup 端口范围（默认 `40000-40100` UDP/TCP）
4. 设置 `ANNOUNCED_IP=公网IP或域名解析IP`
5. NAT 严格场景启用 TURN（在 `.env` 配置）

## 关键日志事件

日志会记录：

- token 创建
- token 消费
- token revoke
- 主播上线/下线
- 观众加入/离开
- 房间结束/暂停

## MVP 功能清单

- [x] 管理员登录（env 用户名密码）
- [x] 创建主播一次性链接
- [x] 创建观众一次性链接（可设 maxViewers）
- [x] 链接一次性消费 + 重复访问失效
- [x] revoke 任意链接（未使用/已使用）
- [x] 暂停主播（实时断流并通知观众）
- [x] 主播共享屏幕开播 + 主动结束
- [x] 观众播放 + 状态提示（连接中/已连接/已断开）

## 常见问题排查

1. 观众看不到画面
- 检查主播是否成功点击“开始共享并开播”
- 检查浏览器控制台是否有 `room-error`
- 检查 `ANNOUNCED_IP` 是否正确

2. NAT/防火墙连接失败
- 开放 `MEDIASOUP_MIN_PORT~MEDIASOUP_MAX_PORT` 的 UDP/TCP
- 配置 TURN（`TURN_URL/TURN_USERNAME/TURN_CREDENTIAL`）

3. 浏览器自动播放限制
- 观众页面点击“点击开始播放”
- 允许站点自动播放权限

4. CPU 占用高
- 降低共享分辨率/帧率
- 减少同时观看人数
- 优先 VP8（当前默认）

5. mediasoup 端口与防火墙
- 确认 Docker/云防火墙同时放行 40000-40100 (UDP+TCP)
- 保证 `ANNOUNCED_IP` 与外网访问地址一致
