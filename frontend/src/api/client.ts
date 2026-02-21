export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    ...options,
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(options.headers ?? {})
    }
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = (data as { error?: string }).error ?? "REQUEST_FAILED";
    throw new Error(error);
  }

  return data as T;
}

export function errorText(code: string) {
  const map: Record<string, string> = {
    NOT_FOUND: "链接无效或已过期",
    ROLE_MISMATCH: "链接无效或已过期",
    REVOKED: "链接无效或已过期",
    ALREADY_USED: "链接无效或已过期",
    INVALID_PAYLOAD: "链接无效或已过期",
    ROOM_NOT_FOUND: "房间不存在",
    INVALID_CREDENTIALS: "用户名或密码错误"
  };
  return map[code] ?? code;
}
