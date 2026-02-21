import jwt, { type SignOptions } from "jsonwebtoken";
import { env } from "../config/env.js";

export interface AdminJwtPayload {
  sub: "admin";
  username: string;
}

export function signAdminJwt(username: string) {
  return jwt.sign({ sub: "admin", username } satisfies AdminJwtPayload, env.JWT_SECRET, {
    expiresIn: env.JWT_EXPIRES_IN as SignOptions["expiresIn"]
  });
}

export function verifyAdminJwt(token: string) {
  return jwt.verify(token, env.JWT_SECRET) as AdminJwtPayload;
}
