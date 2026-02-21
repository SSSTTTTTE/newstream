import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// 支持从项目根目录或 backend 目录运行：优先加载根目录 .env
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });
dotenv.config(); // fallback: 当前工作目录 .env

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().default(3000),
  FRONTEND_ORIGIN: z.string().default("http://localhost:5173"),
  ADMIN_USERNAME: z.string().min(1),
  ADMIN_PASSWORD: z.string().min(1),
  JWT_SECRET: z.string().min(16),
  JWT_EXPIRES_IN: z.string().default("12h"),
  COOKIE_SECURE: z
    .string()
    .optional()
    .transform((v) => (v ? ["1", "true", "yes", "on"].includes(v.toLowerCase()) : false)),
  DATABASE_PATH: z.string().default("./data/app.json"),
  LOG_LEVEL: z.string().default("info"),
  PUBLIC_BASE_URL: z.string().default("http://localhost:5173"),
  MEDIASOUP_MIN_PORT: z.coerce.number().default(40000),
  MEDIASOUP_MAX_PORT: z.coerce.number().default(40100),
  LISTEN_IP: z.string().default("0.0.0.0"),
  ANNOUNCED_IP: z.string().optional(),
  TURN_URL: z.string().optional(),
  TURN_USERNAME: z.string().optional(),
  TURN_CREDENTIAL: z.string().optional(),
  ARCHIVE_RETENTION_DAYS: z.coerce.number().int().min(1).default(7),
  ARCHIVE_SWEEP_MINUTES: z.coerce.number().int().min(1).default(60)
});

export const env = envSchema.parse(process.env);
