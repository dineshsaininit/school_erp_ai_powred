import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** Loads backend/.env (if present) without overriding real environment variables. */
function loadDotEnv() {
  const file = join(__dirname, "..", ".env");
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}
loadDotEnv();

const num = (v: string | undefined, d: number) => (v && !Number.isNaN(Number(v)) ? Number(v) : d);
const env = process.env;

export interface AppConfig {
  port: number;
  host: string;
  nodeEnv: string;
  databaseUrl: string;
  corsOrigins: string[];
  sessionIdleMinutes: number;
  sessionAbsoluteHours: number;
  cookieSecure: boolean;
  /** Wrong passwords allowed from one known device before that device waits out the window. */
  loginMaxFailures: number;
  /** Wrong passwords allowed per account from unknown devices before unknown devices wait out the window. */
  loginAccountMaxFailures: number;
  loginWindowMinutes: number;
  /** Signs the "known device" cookie. Empty = derived from DATABASE_URL (secret on a real server). */
  deviceSecret: string;
  /** AI assistant. Empty key = AI off: every screen still works and drafts fall back to editable templates. */
  aiApiKey: string;
  aiModel: string;
  aiBaseUrl: string;
  aiMonthlyCallLimit: number;
  /** Send uploaded admission documents (birth certificates, ID cards) to the AI provider. Off unless the school agrees. */
  aiDocumentReading: boolean;
  /** Secret that encrypts full Aadhaar numbers. Empty = full numbers cannot be saved (last 4 digits still can). */
  aadhaarKey: string;
  /** Run the weekly coverage nudges and attendance alerts in-process (Mondays). */
  aiScheduler: boolean;
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const nodeEnv = env.NODE_ENV ?? "development";
  return {
    port: num(env.PORT, 4000),
    host: env.HOST || "127.0.0.1",
    nodeEnv,
    databaseUrl: env.DATABASE_URL || "pglite:./.data/pglite",
    // Render sets RENDER_EXTERNAL_URL to the service's own address, so a new deployment works without typing it in.
    corsOrigins: (env.CORS_ORIGINS ?? env.RENDER_EXTERNAL_URL ?? "http://localhost:3000").split(",").map((s) => s.trim()).filter(Boolean),
    sessionIdleMinutes: num(env.SESSION_IDLE_MINUTES, 30),
    sessionAbsoluteHours: num(env.SESSION_ABSOLUTE_HOURS, 12),
    cookieSecure: env.COOKIE_SECURE ? env.COOKIE_SECURE === "true" : nodeEnv === "production",
    loginMaxFailures: num(env.LOGIN_MAX_FAILURES, 5),
    loginAccountMaxFailures: num(env.LOGIN_ACCOUNT_MAX_FAILURES, 10),
    loginWindowMinutes: num(env.LOGIN_WINDOW_MINUTES, 15),
    deviceSecret: env.DEVICE_COOKIE_SECRET ?? "",
    aadhaarKey: env.AADHAAR_KEY ?? "",
    aiApiKey: env.ANTHROPIC_API_KEY ?? "",
    aiModel: env.AI_MODEL || "claude-haiku-5-5",
    aiBaseUrl: (env.AI_BASE_URL || "https://api.anthropic.com").replace(/\/$/, ""),
    aiMonthlyCallLimit: num(env.AI_MONTHLY_CALL_LIMIT, 2000),
    aiDocumentReading: env.AI_DOCUMENT_READING === "true",
    aiScheduler: env.AI_SCHEDULER === "true",
    ...overrides,
  };
}

export const SESSION_COOKIE = "sos_session";
/** Remembers browsers that have signed in successfully, so a stranger's wrong passwords cannot lock the owner out. */
export const DEVICE_COOKIE = "sos_device";
