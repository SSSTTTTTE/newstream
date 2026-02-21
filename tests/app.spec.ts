import { test, expect } from "@playwright/test";

const BASE_FRONTEND = "http://localhost:5173";
const BASE_BACKEND = "http://localhost:3000";
const ADMIN_USER = process.env.ADMIN_USERNAME || "admin";
const ADMIN_PASS = process.env.ADMIN_PASSWORD || "change_me";

// ========== 仅用 HTTP 的测试（不依赖浏览器，CI/沙箱可跑）==========
test.describe("后端健康检查", () => {
  test("GET /health 返回 200 且 ok:true", async ({ request }) => {
    const res = await request.get(`${BASE_BACKEND}/health`);
    expect(res.ok()).toBeTruthy();
    const body = await res.json();
    expect(body).toEqual({ ok: true });
  });
});

test.describe("前端静态与 API", () => {
  test("GET /admin/login 返回 200 且为 SPA 壳子", async ({ request }) => {
    const res = await request.get(BASE_FRONTEND + "/admin/login");
    expect(res.ok()).toBeTruthy();
    const html = await res.text();
    expect(html).toMatch(/Friend Screen Live|id="root"|main\.tsx/i);
  });

  test("POST /api/admin/login 错误密码返回非 2xx", async ({ request }) => {
    const res = await request.post(BASE_BACKEND + "/api/admin/login", {
      data: { username: ADMIN_USER, password: "wrong-password" },
      headers: { "Content-Type": "application/json" }
    });
    expect(res.status()).toBeGreaterThanOrEqual(400);
  });

  test("POST /api/admin/login 正确密码返回 200 并设 Cookie", async ({ request }) => {
    const res = await request.post(BASE_BACKEND + "/api/admin/login", {
      data: { username: ADMIN_USER, password: ADMIN_PASS },
      headers: { "Content-Type": "application/json" }
    });
    expect(res.ok()).toBeTruthy();
    const setCookie = res.headers()["set-cookie"];
    expect(setCookie).toBeDefined();
    expect(String(setCookie)).toMatch(/token|auth|session|admin/i);
  });

  test("未认证访问 /api/admin/rooms 返回 401", async ({ request }) => {
    const res = await request.get(BASE_BACKEND + "/api/admin/rooms");
    expect(res.status()).toBe(401);
  });
});

// ========== 一次性链接与后台取消（Revoke）==========
async function getAdminCookie(request: import("@playwright/test").APIRequestContext): Promise<string> {
  const res = await request.post(BASE_BACKEND + "/api/admin/login", {
    data: { username: ADMIN_USER, password: ADMIN_PASS },
    headers: { "Content-Type": "application/json" }
  });
  expect(res.ok()).toBeTruthy();
  const setCookie = res.headers()["set-cookie"];
  const cookie = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  expect(cookie).toBeDefined();
  return String(cookie);
}

test.describe("一次性链接：后台 Revoke 后链接失效", () => {
  test("创建主播链接 -> 后台 Revoke（未消费）-> consume 返回 410 REVOKED", async ({ request }) => {
    const cookie = await getAdminCookie(request);
    const headers = { "Content-Type": "application/json", Cookie: cookie };

    const createRes = await request.post(BASE_BACKEND + "/api/admin/streamers", {
      data: { streamerName: "RevokeTestStreamer" },
      headers
    });
    expect(createRes.ok()).toBeTruthy();
    const { token } = await createRes.json() as { roomId: string; token: string; url: string };

    const revokeRes = await request.post(BASE_BACKEND + `/api/admin/tokens/${token}/revoke`, { headers });
    expect(revokeRes.ok()).toBeTruthy();

    const consumeRes = await request.post(BASE_BACKEND + "/api/public/consume", {
      data: { token, role: "streamer" },
      headers: { "Content-Type": "application/json" }
    });
    expect(consumeRes.status()).toBe(410);
    const consumeBody = await consumeRes.json() as { error: string };
    expect(consumeBody.error).toBe("REVOKED");
  });

  test("创建主播链接 -> consume 成功 -> 后台 Revoke -> 再次 consume 返回 410 REVOKED", async ({ request }) => {
    const cookie = await getAdminCookie(request);
    const headers = { "Content-Type": "application/json", Cookie: cookie };

    const createRes = await request.post(BASE_BACKEND + "/api/admin/streamers", {
      data: { streamerName: "RevokeAfterConsume" },
      headers
    });
    expect(createRes.ok()).toBeTruthy();
    const { token } = await createRes.json() as { roomId: string; token: string; url: string };

    const consume1Res = await request.post(BASE_BACKEND + "/api/public/consume", {
      data: { token, role: "streamer" },
      headers: { "Content-Type": "application/json" }
    });
    expect(consume1Res.ok()).toBeTruthy();

    const revokeRes = await request.post(BASE_BACKEND + `/api/admin/tokens/${token}/revoke`, { headers });
    expect(revokeRes.ok()).toBeTruthy();

    const consume2Res = await request.post(BASE_BACKEND + "/api/public/consume", {
      data: { token, role: "streamer" },
      headers: { "Content-Type": "application/json" }
    });
    expect(consume2Res.status()).toBe(410);
    const body = await consume2Res.json() as { error: string };
    expect(body.error).toBe("REVOKED");
  });

  test("创建观众链接 -> 后台 Revoke（未消费）-> 观众 consume 返回 410 REVOKED", async ({ request }) => {
    const cookie = await getAdminCookie(request);
    const headers = { "Content-Type": "application/json", Cookie: cookie };

    const streamerRes = await request.post(BASE_BACKEND + "/api/admin/streamers", {
      data: { streamerName: "RoomForViewerRevoke" },
      headers
    });
    expect(streamerRes.ok()).toBeTruthy();
    const { roomId } = await streamerRes.json() as { roomId: string; token: string; url: string };

    const viewerRes = await request.post(BASE_BACKEND + `/api/admin/rooms/${roomId}/viewer-links`, {
      data: { maxViewers: 5 },
      headers
    });
    expect(viewerRes.ok()).toBeTruthy();
    const { token: viewerToken } = await viewerRes.json() as { roomId: string; token: string; url: string };

    const revokeRes = await request.post(BASE_BACKEND + `/api/admin/tokens/${viewerToken}/revoke`, { headers });
    expect(revokeRes.ok()).toBeTruthy();

    const consumeRes = await request.post(BASE_BACKEND + "/api/public/consume", {
      data: { token: viewerToken, role: "viewer" },
      headers: { "Content-Type": "application/json" }
    });
    expect(consumeRes.status()).toBe(410);
    const body = await consumeRes.json() as { error: string };
    expect(body.error).toBe("REVOKED");
  });

  test("创建观众链接 -> 观众 consume 成功 -> 后台 Revoke -> 再次 consume 返回 410 REVOKED", async ({ request }) => {
    const cookie = await getAdminCookie(request);
    const headers = { "Content-Type": "application/json", Cookie: cookie };

    const streamerRes = await request.post(BASE_BACKEND + "/api/admin/streamers", {
      data: { streamerName: "ViewerConsumeThenRevoke" },
      headers
    });
    expect(streamerRes.ok()).toBeTruthy();
    const { roomId } = await streamerRes.json() as { roomId: string; token: string; url: string };

    const viewerRes = await request.post(BASE_BACKEND + `/api/admin/rooms/${roomId}/viewer-links`, {
      data: { maxViewers: 5 },
      headers
    });
    expect(viewerRes.ok()).toBeTruthy();
    const { token: viewerToken } = await viewerRes.json() as { roomId: string; token: string; url: string };

    const consume1Res = await request.post(BASE_BACKEND + "/api/public/consume", {
      data: { token: viewerToken, role: "viewer" },
      headers: { "Content-Type": "application/json" }
    });
    expect(consume1Res.ok()).toBeTruthy();

    const revokeRes = await request.post(BASE_BACKEND + `/api/admin/tokens/${viewerToken}/revoke`, { headers });
    expect(revokeRes.ok()).toBeTruthy();

    const consume2Res = await request.post(BASE_BACKEND + "/api/public/consume", {
      data: { token: viewerToken, role: "viewer" },
      headers: { "Content-Type": "application/json" }
    });
    expect(consume2Res.status()).toBe(410);
    const body = await consume2Res.json() as { error: string };
    expect(body.error).toBe("REVOKED");
  });
});

test.describe("一次性链接：未 Revoke 时 consume 行为", () => {
  test("主播链接首次 consume 成功，返回 accessKey 与 roomId", async ({ request }) => {
    const cookie = await getAdminCookie(request);
    const headers = { "Content-Type": "application/json", Cookie: cookie };

    const createRes = await request.post(BASE_BACKEND + "/api/admin/streamers", {
      data: { streamerName: "ConsumeOnceStreamer" },
      headers
    });
    expect(createRes.ok()).toBeTruthy();
    const { token, roomId } = await createRes.json() as { roomId: string; token: string; url: string };

    const consumeRes = await request.post(BASE_BACKEND + "/api/public/consume", {
      data: { token, role: "streamer" },
      headers: { "Content-Type": "application/json" }
    });
    expect(consumeRes.ok()).toBeTruthy();
    const body = await consumeRes.json() as { accessKey: string; roomId: string; streamerName: string };
    expect(body.accessKey).toBeDefined();
    expect(body.roomId).toBe(roomId);
    expect(body.streamerName).toBe("ConsumeOnceStreamer");
  });

  test("不存在的 token consume 返回 410 NOT_FOUND", async ({ request }) => {
    const consumeRes = await request.post(BASE_BACKEND + "/api/public/consume", {
      data: { token: "nonexistent_token_12345", role: "streamer" },
      headers: { "Content-Type": "application/json" }
    });
    expect(consumeRes.status()).toBe(410);
    const body = await consumeRes.json() as { error: string };
    expect(body.error).toBe("NOT_FOUND");
  });

  test("主播链接用于 viewer 角色 consume 返回 410 ROLE_MISMATCH", async ({ request }) => {
    const cookie = await getAdminCookie(request);
    const headers = { "Content-Type": "application/json", Cookie: cookie };

    const createRes = await request.post(BASE_BACKEND + "/api/admin/streamers", {
      data: { streamerName: "RoleMismatchTest" },
      headers
    });
    expect(createRes.ok()).toBeTruthy();
    const { token } = await createRes.json() as { roomId: string; token: string; url: string };

    const consumeRes = await request.post(BASE_BACKEND + "/api/public/consume", {
      data: { token, role: "viewer" },
      headers: { "Content-Type": "application/json" }
    });
    expect(consumeRes.status()).toBe(410);
    const body = await consumeRes.json() as { error: string };
    expect(body.error).toBe("ROLE_MISMATCH");
  });
});

// ========== 需真实浏览器的 E2E（本地运行 npx playwright test 时执行）==========
test.describe("前端页面 [E2E]", () => {
  test("首页重定向到 /admin/login", async ({ page }) => {
    await page.goto(BASE_FRONTEND + "/");
    await expect(page).toHaveURL(/\/admin\/login/);
  });

  test("管理员登录页可访问且包含表单", async ({ page }) => {
    await page.goto(BASE_FRONTEND + "/admin/login");
    await expect(page).toHaveTitle(/Friend Screen Live|Vite/);
    await expect(page.getByRole("heading", { name: /管理员登录/ })).toBeVisible();
    await expect(page.getByRole("textbox")).toBeVisible();
    await expect(page.getByRole("button", { name: /登录/ })).toBeVisible();
  });

  test("错误 token 的 stream 页面可访问并显示错误态", async ({ page }) => {
    await page.goto(BASE_FRONTEND + "/stream/invalid-token-123");
    await page.waitForLoadState("networkidle");
    const body = page.locator("body");
    await expect(body).toContainText(/无效|过期|错误|expired|invalid/i, { timeout: 10000 });
  });

  test("错误 token 的 watch 页面可访问", async ({ page }) => {
    await page.goto(BASE_FRONTEND + "/watch/invalid-token-456");
    await page.waitForLoadState("networkidle");
    await expect(page.locator("body")).toBeVisible();
  });
});

test.describe("管理员登录与后台 [E2E]", () => {
  test("使用正确账号可登录并进入管理后台", async ({ page }) => {
    await page.goto(BASE_FRONTEND + "/admin/login");
    await page.getByRole("textbox").fill(ADMIN_USER);
    await page.getByLabel(/密码/).fill(ADMIN_PASS);
    await page.getByRole("button", { name: /登录/ }).click();
    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.locator("body")).toContainText(/房间|链接|创建|管理/i, { timeout: 8000 });
  });

  test("错误密码登录显示错误", async ({ page }) => {
    await page.goto(BASE_FRONTEND + "/admin/login");
    await page.getByRole("textbox").fill(ADMIN_USER);
    await page.getByLabel(/密码/).fill("wrong-password");
    await page.getByRole("button", { name: /登录/ }).click();
    await expect(page.getByText(/错误|失败|invalid|incorrect/i)).toBeVisible({ timeout: 5000 });
    await expect(page).toHaveURL(/\/admin\/login/);
  });
});

test.describe("管理后台功能（需已登录）[E2E]", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(BASE_FRONTEND + "/admin/login");
    await page.getByRole("textbox").fill(ADMIN_USER);
    await page.getByLabel(/密码/).fill(ADMIN_PASS);
    await page.getByRole("button", { name: /登录/ }).click();
    await expect(page).toHaveURL(/\/admin$/);
  });

  test("后台可创建主播链接", async ({ page }) => {
    await expect(page.getByPlaceholder("主播名称")).toBeVisible({ timeout: 5000 });
    await page.getByPlaceholder("主播名称").fill("测试主播");
    await page.getByRole("button", { name: "创建" }).first().click();
    await expect(page.getByText(/主播链接已创建|stream\//i)).toBeVisible({ timeout: 8000 });
  });
});

test.describe("未登录访问保护 [E2E]", () => {
  test("未登录访问 /admin 会重定向到登录页", async ({ page }) => {
    await page.goto(BASE_FRONTEND + "/admin");
    await expect(page).toHaveURL(/\/admin\/login/);
  });
});
