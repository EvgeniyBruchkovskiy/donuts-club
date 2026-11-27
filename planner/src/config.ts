import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

export interface Config {
  socialUrl: string;
  plannerPin: string;
  tgToken: string;
  tgApiUrl: string;
  tgChannelId: string;
  plannerCmd: string;
  dataDir: string;
  repeatDays: number;
  reelsPerDay: number;
  storiesPerDay: number;
  postsPerDay: number;
  captionScript: string;
  brainTimeoutMs: number;
}

export function parseEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m || line.trimStart().startsWith("#")) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[m[1]] = v;
  }
  return out;
}

const int = (v: string | undefined, d: number, min: number, max: number) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : d;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env, file = join(ROOT, ".env")): Config {
  const e = { ...(existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {}), ...env } as Record<string, string | undefined>;
  return {
    socialUrl: e.SOCIAL_URL || "https://europe-central2-named-vine-322614.cloudfunctions.net/socialAction",
    plannerPin: e.PLANNER_PIN ?? "",
    tgToken: e.TG_BOT_TOKEN ?? "",
    tgApiUrl: (e.TG_API_URL || "http://127.0.0.1:8081").replace(/\/+$/, ""),
    tgChannelId: e.TG_CHANNEL_ID ?? "",
    plannerCmd: e.PLANNER_CMD ?? "",
    dataDir: e.DATA_DIR || join(homedir(), "Library", "Application Support", "DonutsPlanner"),
    repeatDays: int(e.REPEAT_DAYS, 14, 1, 120),
    reelsPerDay: int(e.REELS_PER_DAY, 1, 0, 1),
    storiesPerDay: int(e.STORIES_PER_DAY, 3, 0, 4),
    postsPerDay: int(e.POSTS_PER_DAY, 1, 1, 6),
    captionScript: join(ROOT, "tools", "caption.swift"),
    brainTimeoutMs: int(e.BRAIN_TIMEOUT_MIN, 15, 1, 60) * 60_000,
  };
}

export function need(cfg: Config, keys: (keyof Config)[]): void {
  const missing = keys.filter((k) => !cfg[k]);
  if (missing.length) throw new Error(`У planner/.env не заповнено: ${missing.map((k) => KEY_NAMES[k]).join(", ")}`);
}

const KEY_NAMES: Partial<Record<keyof Config, string>> = {
  plannerPin: "PLANNER_PIN",
  tgToken: "TG_BOT_TOKEN",
  tgChannelId: "TG_CHANNEL_ID",
  plannerCmd: "PLANNER_CMD",
};
