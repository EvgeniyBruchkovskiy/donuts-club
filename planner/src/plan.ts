import { spawn } from "node:child_process";
import type { Video } from "./library.js";
import type { RecentPost } from "./social.js";

export interface PlanPost {
  type: "reel" | "story";
  platforms: ("instagram" | "threads")[];
  media_id: string;
  caption: string;
  overlay_text?: string;
  scheduled_at: string;
  reason: string;
}

export interface Plan {
  posts: PlanPost[];
  need_to_shoot: string[];
  notes: string;
}

export interface PlanContext {
  now: Date;
  videos: Video[];
  recent: RecentPost[];
  repeatDays: number;
  reelsPerDay: number;
  storiesPerDay: number;
  postsPerDay: number;
}

export interface Checked {
  posts: (PlanPost & { at: Date })[];
  dropped: { post: unknown; why: string }[];
  needToShoot: string[];
  notes: string;
}

const KYIV = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Kyiv", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

export function kyiv(t: Date) {
  const p = Object.fromEntries(KYIV.formatToParts(t).map((x) => [x.type, x.value]));
  return { y: Number(p.year), mo: Number(p.month), d: Number(p.day), h: Number(p.hour), mi: Number(p.minute) };
}

export const dayKey = (t: Date) => {
  const k = kyiv(t);
  return `${k.y}-${k.mo}-${k.d}`;
};

export const kyivText = (t: Date) => {
  const k = kyiv(t);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(k.d)}.${p(k.mo)} ${p(k.h)}:${p(k.mi)}`;
};

const KIDS = /(діт|дит|малеч|майстер-?клас|мастер-?класс|kids|child)/i;
const CONSENT = /#згода/i;
const HASHTAG = /#[\p{L}\p{N}_]+/gu;
const GAP_MS = 30 * 60_000;
const MIN_LEAD_MS = 60 * 60_000;
const HORIZON_MS = 36 * 3600_000;
const LIVE = new Set(["scheduled", "publishing", "published", "pending_approval"]);

export function extractJson(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  const body = fenced ? fenced[1] : text;
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("у відповіді немає JSON");
  return JSON.parse(body.slice(start, end + 1));
}

function why(p: Record<string, unknown>, ctx: PlanContext, accepted: (PlanPost & { at: Date })[]): string | null {
  if (p.type !== "reel" && p.type !== "story") return "type має бути reel або story";
  const platforms = Array.isArray(p.platforms) ? p.platforms : [];
  if (!platforms.length || platforms.some((x) => x !== "instagram" && x !== "threads") || !platforms.includes("instagram")) return "platforms: instagram або instagram+threads";
  if (p.type === "story" && platforms.includes("threads")) return "сторіс лише в Instagram";
  const video = ctx.videos.find((v) => v.id === p.media_id);
  if (!video) return `немає відео ${String(p.media_id)}`;
  if (video.status !== "new") return `відео ${video.id} вже використане`;
  if (accepted.some((a) => a.media_id === video.id)) return `відео ${video.id} двічі в плані`;
  const since = ctx.now.getTime() - ctx.repeatDays * 24 * 3600_000;
  if (ctx.recent.some((r) => r.sourceRef === video.id && r.status !== "rejected" && new Date(r.scheduledAt).getTime() >= since)) return `відео ${video.id} вже було за ${ctx.repeatDays} днів`;
  if (KIDS.test(video.caption) && !CONSENT.test(video.caption)) return `на відео ${video.id} діти, а в підписі Іри немає #згода`;
  if (p.type === "reel") {
    if (video.orientation !== "9:16") return `для Reels потрібне вертикальне відео, а ${video.id} — ${video.orientation}`;
    if (video.duration < 7 || video.duration > 60) return `Reels 7–60 с, а ${video.id} — ${video.duration} с`;
  } else if (video.duration < 3) return `сторіс від 3 с, а ${video.id} — ${video.duration} с`;
  const caption = typeof p.caption === "string" ? p.caption.trim() : "";
  if (p.type === "reel") {
    if (!caption) return "Reels без підпису";
    if (caption.length > 2200) return "підпис довший за 2200";
    if (platforms.includes("threads") && caption.length > 500) return "для Threads підпис до 500 символів";
    if ((caption.match(HASHTAG) ?? []).length > 5) return "забагато хештегів (до 5)";
  }
  if (p.overlay_text !== undefined && (typeof p.overlay_text !== "string" || p.overlay_text.length > 80 || p.type !== "story")) return "overlay_text лише для сторіс і до 80 символів";
  const reason = typeof p.reason === "string" ? p.reason.trim() : "";
  if (reason.length < 10 || reason.length > 500) return "reason 10–500 символів";
  const at = new Date(String(p.scheduled_at));
  if (Number.isNaN(at.getTime())) return "scheduled_at не дата";
  if (at.getTime() < ctx.now.getTime() + MIN_LEAD_MS || at.getTime() > ctx.now.getTime() + HORIZON_MS) return "час має бути через 1–36 годин";
  const k = kyiv(at);
  const minute = k.h * 60 + k.mi;
  if (minute < 8 * 60 || minute > 22 * 60) return "час лише з 08:00 до 22:00 за Києвом";
  const busy = [...ctx.recent.filter((r) => LIVE.has(r.status)).map((r) => new Date(r.scheduledAt).getTime()), ...accepted.map((a) => a.at.getTime())];
  if (busy.some((t) => Math.abs(t - at.getTime()) < GAP_MS)) return "менше 30 хв до іншої публікації";
  const day = dayKey(at);
  const sameDay = [
    ...ctx.recent.filter((r) => LIVE.has(r.status) && r.platforms.includes("instagram") && dayKey(new Date(r.scheduledAt)) === day).map((r) => (r.kind === "video" ? "reel" : r.kind === "story" ? "story" : "other")),
    ...accepted.filter((a) => dayKey(a.at) === day).map((a) => a.type),
  ];
  if (p.type === "reel" && sameDay.filter((x) => x === "reel").length >= ctx.reelsPerDay) return "ліміт Reels на цей день";
  if (p.type === "story" && sameDay.filter((x) => x === "story").length >= ctx.storiesPerDay) return "ліміт сторіс на цей день";
  if (sameDay.length >= ctx.postsPerDay) return "ліміт публікацій на цей день";
  return null;
}

export function checkPlan(raw: unknown, ctx: PlanContext): Checked {
  const r = (raw ?? {}) as Record<string, unknown>;
  const posts = Array.isArray(r.posts) ? (r.posts as Record<string, unknown>[]) : [];
  const accepted: (PlanPost & { at: Date })[] = [];
  const dropped: Checked["dropped"] = [];
  for (const p of posts.slice(0, 12)) {
    const problem = why(p ?? {}, ctx, accepted);
    if (problem) {
      dropped.push({ post: p, why: problem });
      continue;
    }
    accepted.push({
      type: p.type as PlanPost["type"],
      platforms: (p.type === "story" ? ["instagram"] : ["instagram", "threads"].filter((x) => (p.platforms as string[]).includes(x))) as PlanPost["platforms"],
      media_id: String(p.media_id),
      caption: p.type === "story" ? "" : String(p.caption).trim(),
      ...(typeof p.overlay_text === "string" && p.overlay_text.trim() ? { overlay_text: p.overlay_text.trim() } : {}),
      scheduled_at: String(p.scheduled_at),
      reason: String(p.reason).trim(),
      at: new Date(String(p.scheduled_at)),
    });
  }
  const needToShoot = (Array.isArray(r.need_to_shoot) ? r.need_to_shoot : []).filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim()).slice(0, 10);
  return { posts: accepted.sort((a, b) => a.at.getTime() - b.at.getTime()), dropped, needToShoot, notes: typeof r.notes === "string" ? r.notes.trim() : "" };
}

export function runBrain(cmd: string, prompt: string, cwd: string, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn("/bin/zsh", ["-lc", cmd], { cwd, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      reject(new Error("планувальник не встиг відповісти"));
    }, timeoutMs);
    child.stdout.on("data", (c) => (out += c));
    child.stderr.on("data", (c) => (err += c));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(out);
      else reject(new Error(`команда планування завершилась з кодом ${code}: ${err.slice(-500)}`));
    });
    child.stdin.end(prompt);
  });
}
