import crypto from "node:crypto";

export function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString("base64url");
}

export function randomRoomId() {
  return crypto.randomBytes(6).toString("base64url");
}

export function nowIso() {
  return new Date().toISOString();
}
