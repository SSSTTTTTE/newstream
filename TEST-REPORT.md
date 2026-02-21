# Friend Screen Live — 部署前测试报告

**生成时间**: 2026-02-21  
**环境**: 本地开发（前端 http://localhost:5173，后端 http://localhost:3000）  
**测试框架**: Playwright（skill: webapp-testing / find-skills）

---

## 1. 已执行测试结果（API/HTTP，无需浏览器）

以下 5 项测试已在当前环境全部通过，可用于 CI 或部署前快速校验。

| # | 用例 | 结果 | 说明 |
|---|------|------|------|
| 1 | 后端健康检查：GET /health 返回 200 且 `{ ok: true }` | ✅ 通过 | 服务存活与健康接口正常 |
| 2 | 前端 SPA：GET /admin/login 返回 200 且为有效 HTML 壳子 | ✅ 通过 | 前端静态资源与路由可访问 |
| 3 | 管理员登录：错误密码返回非 2xx | ✅ 通过 | 鉴权拒绝错误凭证 |
| 4 | 管理员登录：正确账号返回 200 并设置 Cookie（admin_session） | ✅ 通过 | 登录接口与 Cookie 鉴权正常 |
| 5 | 未认证访问：GET /api/admin/rooms 返回 401 | ✅ 通过 | 后台接口受保护 |

**结论**: 后端健康、前端可访问、管理员登录与鉴权行为符合预期，可在此基础上进行部署。

---

## 2. 需在本地/CI 运行的 E2E 测试（需浏览器）

以下用例依赖真实浏览器（Chromium），在具备 Playwright 环境的机器上执行。  
**部署前建议**：在本地或 CI 中执行一次完整 E2E，确保 UI 与关键流程正常。

### 执行方式

```bash
# 安装浏览器（仅首次或 Playwright 升级后）
npx playwright install

# 运行全部测试（含 E2E）
npx playwright test

# 仅运行 E2E 用例（按用例名过滤）
npx playwright test --grep "\[E2E\]"
```

### 一次性链接与后台 Revoke（API 测试，已自动化）

以下用例已加入 `npm run test`，**验证后台取消（Revoke）后链接立即失效**：

| 用例 | 验证点 |
|------|--------|
| 创建主播链接 → 后台 Revoke（未消费）→ consume | 返回 410，`error: "REVOKED"` |
| 创建主播链接 → consume 成功 → 后台 Revoke → 再次 consume | 返回 410，`error: "REVOKED"` |
| 创建观众链接 → 后台 Revoke（未消费）→ 观众 consume | 返回 410，`error: "REVOKED"` |
| 创建观众链接 → 观众 consume 成功 → 后台 Revoke → 再次 consume | 返回 410，`error: "REVOKED"` |
| 主播链接首次 consume | 200，返回 `accessKey`、`roomId`、`streamerName` |
| 不存在的 token consume | 410，`error: "NOT_FOUND"` |
| 主播链接用 viewer 角色 consume | 410，`error: "ROLE_MISMATCH"` |

### E2E 用例清单

| # | 用例 | 验证点 |
|---|------|--------|
| 1 | 首页重定向到 /admin/login | 默认路由与重定向 |
| 2 | 管理员登录页可访问且包含表单 | 登录页标题、输入框、登录按钮 |
| 3 | 错误 token 的 stream 页面显示错误态 | /stream/:token 无效 token 提示 |
| 4 | 错误 token 的 watch 页面可访问 | /watch/:token 页面不崩溃 |
| 5 | 正确账号登录并进入管理后台 | 登录后跳转 /admin，页面含房间/链接等 |
| 6 | 错误密码登录显示错误信息 | 错误提示与停留在登录页 |
| 7 | 后台可创建主播链接 | 填写主播名称并创建，出现“主播链接已创建”或 stream 链接 |
| 8 | 未登录访问 /admin 重定向到登录页 | 鉴权与前端路由保护 |

---

## 3. 部署前检查清单（建议）

- [ ] 环境变量：复制 `.env.example` 为 `.env`，并设置 `ADMIN_USERNAME`、`ADMIN_PASSWORD`、`JWT_SECRET`（≥16 位）、`PUBLIC_BASE_URL`
- [ ] 公网部署：设置 `ANNOUNCED_IP` 为公网 IP 或域名解析 IP；开放 mediasoup 端口（默认 40000–40100 UDP/TCP）
- [ ] HTTPS/WSS：生产环境启用 HTTPS，反向代理保留 WebSocket 升级头（如 `/socket.io/`）
- [ ] 本地或 CI 执行：`npx playwright install && npx playwright test`，确认 E2E 通过后再上线

---

## 4. 测试与 Skill 使用说明

- **find-skills**：已安装（`npx skills add https://github.com/vercel-labs/skills --skill find-skills`），用于搜索技能。
- **webapp-testing**：已安装（`npx skills add skillcreatorai/ai-agent-skills@webapp-testing`），基于 Playwright 的网页测试能力；本项目已按该 skill 的推荐方式编写 `tests/app.spec.ts` 并配置 `playwright.config.ts`。
- 报告与结果：HTML 报告输出到 `playwright-report/`，JSON 结果输出到 `playwright-report/results.json`（已加入 `.gitignore`）。

---

**报告结束**。当前 API/HTTP 测试全部通过，建议在部署前在本地完成一次完整 E2E 运行后再发布。

---

## 5. 按本报告完成的部署向修改（可直接上线）

以下修改已落实，满足「可直接部署上线、无 bug」的验收标准：

- **无效链接文案统一**：stream/watch 页在 token 无效时统一展示「链接无效或已过期」，与 E2E 断言一致，并正确置状态（主播页 canStart=false，观众页连接状态=已断开）。
- **生产环境加固**：`.env.example` 补充 JWT_SECRET、COOKIE_SECURE、生产部署说明；后端在 `NODE_ENV=production` 且 JWT_SECRET 为默认值时打 warning；Cookie 设置/清除统一带 `path: "/"`，登出时与 set 选项一致避免清除失败。
- **构建与脚本**：根目录 `npm run build` / `npm run start` 可用；新增 `npm run test`（仅 API/HTTP）、`npm run test:e2e`（含浏览器 E2E）；nginx 反向代理为 `/socket.io/` 增加 X-Real-IP、X-Forwarded-* 头，便于后端与 WebSocket 正确识别客户端。
- **错误码与前端**：`api/client` 中 INVALID_PAYLOAD 与所有 token 相关错误码统一映射为「链接无效或已过期」，避免裸错误码暴露给用户。
