import fs from "node:fs";
import path from "node:path";
import { env } from "../config/env.js";
import type { RoomRow, TokenRow } from "../types/models.js";

interface DbShape {
  rooms: RoomRow[];
  tokens: TokenRow[];
}

const dbPath = path.resolve(process.cwd(), env.DATABASE_PATH);
const dir = path.dirname(dbPath);
if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

if (!fs.existsSync(dbPath)) {
  const initial: DbShape = { rooms: [], tokens: [] };
  fs.writeFileSync(dbPath, JSON.stringify(initial, null, 2), "utf-8");
}

function readDb(): DbShape {
  const raw = fs.readFileSync(dbPath, "utf-8");
  return JSON.parse(raw) as DbShape;
}

function writeDb(data: DbShape) {
  fs.writeFileSync(dbPath, JSON.stringify(data, null, 2), "utf-8");
}

export function transaction<T>(fn: (data: DbShape) => T): T {
  const data = readDb();
  const result = fn(data);
  writeDb(data);
  return result;
}

export function readOnly<T>(fn: (data: DbShape) => T): T {
  const data = readDb();
  return fn(data);
}
