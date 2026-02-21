# 服务器部署指南（CentOS 7.6 + 宝塔面板）

本文档引导你在 **CentOS 7.6（自带宝塔和环境）** 上部署本项目，采用 **Docker Compose** 运行前后端，用 **宝塔 Nginx** 做反向代理与 HTTPS。

---

## 一、部署前准备

### 1.1 服务器信息确认（你当前环境）

- **系统**：CentOS 7.6（推荐自带宝塔和环境）
- **配置**：4 核 CPU、4G 内存、50G 系统盘、10M 带宽、1 个公网 IP
- **要点**：需开放 **80、443、3000（或仅通过 Nginx 代理）、40000–40100（UDP + TCP）**

### 1.2 你需要准备

- 服务器 **SSH 登录**（root 或 sudo 用户）
- 一个 **域名**（可选但强烈建议，用于 HTTPS；没有则先用 IP）
- 宝塔面板已安装并可访问（若未装，可先装宝塔再按下面步骤操作）

---

## 二、安装 Docker 与 Docker Compose（宝塔未带时）

SSH 登录服务器后执行：

```bash
# 安装 Docker（CentOS 7）
sudo yum install -y yum-utils
sudo yum-config-manager --add-repo https://download.docker.com/linux/centos/docker-ce.repo
sudo yum install -y docker-ce docker-ce-cli containerd.io
sudo systemctl start docker
sudo systemctl enable docker

# 安装 Docker Compose 插件
sudo yum install -y docker-compose-plugin
# 或手动安装：https://docs.docker.com/compose/install/linux/
```

验证：

```bash
docker --version
docker compose version
```

---

## 三、上传代码并配置环境变量

### 3.1 上传项目到服务器

任选其一：

- **方式 A**：本机打包后上传  
  - 在本地项目根目录执行：`tar --exclude=node_modules --exclude=.git -czvf newstream.tar.gz .`  
  - 用宝塔「文件」或 `scp` 上传 `newstream.tar.gz` 到服务器，例如 `/www/wwwroot/newstream/`，然后解压：`tar -xzvf newstream.tar.gz`

- **方式 B**：服务器上 git clone（若你已把代码推到 Git 仓库）  
  ```bash
  cd /www/wwwroot   # 或你希望放的目录
  git clone <你的仓库地址> newstream
  cd newstream
  ```

### 3.2 创建生产环境 `.env`

```bash
cd /www/wwwroot/newstream   # 换成你的实际路径
cp .env.example .env
nano .env   # 或用 vi / 宝塔编辑器
```

**必须修改的项**（把下面值改成你自己的）：

```env
# 管理员账号（生产务必改）
ADMIN_USERNAME=admin
ADMIN_PASSWORD=你的强密码

# JWT 密钥，至少 16 字符，建议随机生成
JWT_SECRET=随机至少16字符的密钥

# 公网访问地址（有域名用 https://你的域名，没有则 https://你的公网IP）
PUBLIC_BASE_URL=https://你的域名或IP
FRONTEND_ORIGIN=https://你的域名或IP

# 生产 HTTPS 必须为 true
COOKIE_SECURE=true

# 重要：填服务器公网 IP，WebRTC 连接需要
ANNOUNCED_IP=你的服务器公网IP
```

生成随机 JWT_SECRET 示例：

```bash
openssl rand -base64 24
```

保存退出。

---

## 四、用 Docker Compose 启动服务

在项目根目录执行：

```bash
cd /www/wwwroot/newstream
docker compose up -d --build
```

检查容器与端口：

```bash
docker compose ps
```

应看到 `backend`（3000、40000–40100）和 `frontend`（8080）在运行。

- 后端健康检查：`curl http://127.0.0.1:3000/health`  
- 前端（容器内）：`curl -I http://127.0.0.1:8080`

---

## 五、宝塔 Nginx 反向代理 + HTTPS

### 5.1 在宝塔中添加站点

1. 登录宝塔面板。
2. **网站 → 添加站点**  
   - 域名：填你的域名（或先填服务器公网 IP）  
   - 根目录：可随意（例如 `/www/wwwroot/newstream-web`），因为我们会用反向代理，不直接指向代码目录。  
   - PHP：选「纯静态」或「不创建」即可。

### 5.2 配置 Nginx 反向代理

进入该站点 → **设置 → 反向代理 → 添加反向代理**：

- **代理名称**：例如 `newstream`
- **目标 URL**：`http://127.0.0.1:8080`（前端容器端口）
- **发送域名**：`$host`

若宝塔生成的配置里没有下面这些，请到 **设置 → 配置文件** 中，在对应 `server { ... }` 里修改/补充为类似下面（注意替换 `你的域名` 和注释中的说明）：

```nginx
# 前端 + 后端 API + WebSocket 统一通过 80/443
location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}

location /api/ {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}

location /socket.io/ {
    proxy_pass http://127.0.0.1:3000/socket.io/;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 86400;
}
```

保存并重载 Nginx。

### 5.3 开启 HTTPS（强烈建议）

- 在宝塔该站点 → **SSL** → 选 **Let’s Encrypt** 申请免费证书并强制 HTTPS。  
- 若没有域名，可先用 IP 访问 HTTP 做测试，但生产建议用域名 + HTTPS（WebRTC 在部分浏览器要求安全上下文）。

---

## 六、防火墙与安全组（必须）

WebRTC/mediasoup 需要 **UDP/TCP 40000–40100** 直连服务器。

### 6.1 宝塔防火墙

宝塔 → **安全** → **防火墙**，放行：

- **80**（HTTP）
- **443**（HTTPS）
- **40000–40100**（TCP 和 UDP 都要）

若端口范围只能填一个，可先放行 **40000** 和 **40100**，再根据宝塔界面是否支持范围添加 40001–40099。

### 6.2 云厂商安全组

若服务器在阿里云/腾讯云等，在 **安全组** 中同样放行：

- 入方向：80、443、40000–40100（TCP + UDP）

否则观众可能无法连上 mediasoup，导致无法看流。

---

## 七、验证部署

1. **HTTPS 访问**：`https://你的域名/admin/login`，用 `.env` 里的管理员账号登录。  
2. **创建链接**：在管理后台创建主播/观众链接，用无痕窗口打开观众链接，再在主播链接里「开始共享并开播」，观众应能看到画面。  
3. **后端健康**：`curl https://你的域名/health`（若你配置了 `/health` 走后端）或直接 `curl http://127.0.0.1:3000/health`。

---

## 八、常用运维命令

```bash
cd /www/wwwroot/newstream

# 查看日志
docker compose logs -f

# 仅重启后端
docker compose restart backend

# 停止
docker compose down

# 更新代码后重新构建并启动
git pull   # 若用 git
docker compose up -d --build
```

---

## 九、注意事项小结

| 项目 | 说明 |
|------|------|
| **ANNOUNCED_IP** | 必须设为服务器公网 IP，否则 WebRTC 可能连不上 |
| **COOKIE_SECURE** | 生产用 HTTPS 时必须为 `true` |
| **HTTPS** | 生产务必开启，并设 `PUBLIC_BASE_URL` / `FRONTEND_ORIGIN` 为 `https://...` |
| **端口 40000–40100** | 防火墙 + 安全组都要放行 UDP 和 TCP |
| **数据与日志** | 在 `backend/data`、`backend/logs`，Docker 已做卷映射，注意定期备份 |

按以上步骤完成后，你的「朋友间屏幕共享直播」服务即可在 CentOS 7.6 + 宝塔 的服务器上对外提供访问。若某一步报错，可把报错信息贴出来再排查。
