import { NextFunction, Request, Response } from "express";
import { verifyAdminJwt } from "./authService.js";

export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  const token = req.cookies.admin_session;
  if (!token) {
    res.status(401).json({ error: "UNAUTHORIZED" });
    return;
  }

  try {
    const payload = verifyAdminJwt(token);
    if (payload.sub !== "admin") {
      res.status(401).json({ error: "UNAUTHORIZED" });
      return;
    }
    req.admin = { username: payload.username };
    next();
  } catch {
    res.status(401).json({ error: "UNAUTHORIZED" });
  }
}
