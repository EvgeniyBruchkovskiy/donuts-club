import { UserError } from "../errors.js";
import { AWAITING, checkTexts, filesOf, LIMITS, SMSG, type SocialPost } from "./model.js";
import type { SocialDeps } from "./publisher.js";

export const APPROVAL = {
  reelsPerDay: 1,
  storiesPerDay: 4,
  postsPerDay: 1,
  gapMs: 30 * 60_000,
  fromMinute: 8 * 60,
  toMinute: 22 * 60,
  minLeadMs: 2 * 60_000,
  reasonChars: 500,
};

const KYIV = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Kyiv", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

export interface KyivTime {
  y: number;
  mo: number;
  d: number;
  h: number;
  mi: number;
}

export function kyiv(t: Date): KyivTime {
  const p = Object.fromEntries(KYIV.formatToParts(t).map((x) => [x.type, x.value]));
  return { y: Number(p.year), mo: Number(p.month), d: Number(p.day), h: Number(p.hour), mi: Number(p.minute) };
}

const offsetAt = (ms: number) => {
  const k = kyiv(new Date(ms));
  return Date.UTC(k.y, k.mo - 1, k.d, k.h, k.mi) - Math.floor(ms / 60_000) * 60_000;
};

export function fromKyiv(y: number, mo: number, d: number, h: number, mi: number): Date {
  const local = Date.UTC(y, mo - 1, d, h, mi);
  const first = local - offsetAt(local);
  return new Date(local - offsetAt(first));
}

export const dayKey = (t: Date) => {
  const k = kyiv(t);
  return `${k.y}-${k.mo}-${k.d}`;
};

const pad = (n: number) => String(n).padStart(2, "0");
const WEEKDAYS = ["нд", "пн", "вт", "ср", "чт", "пт", "сб"];

export function kyivLabel(t: Date): string {
  const k = kyiv(t);
  const weekday = WEEKDAYS[new Date(Date.UTC(k.y, k.mo - 1, k.d)).getUTCDay()];
  return `${weekday} ${pad(k.d)}.${pad(k.mo)} о ${pad(k.h)}:${pad(k.mi)}`;
}

export function parseKyivTime(text: string, now: Date): Date | null {
  const m = /^\s*(?:(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?\s+)?(\d{1,2})[:.](\d{2})\s*$/.exec(text);
  if (!m) return null;
  const [, dd, mm, yyyy, hh, mi] = m;
  const h = Number(hh);
  const minute = Number(mi);
  if (h > 23 || minute > 59) return null;
  const today = kyiv(now);
  if (!dd) {
    let t = fromKyiv(today.y, today.mo, today.d, h, minute);
    if (t.getTime() <= now.getTime()) t = new Date(t.getTime() + 24 * 3600_000);
    return t;
  }
  const day = Number(dd);
  const month = Number(mm);
  if (day < 1 || day > 31 || month < 1 || month > 12) return null;
  let t = fromKyiv(yyyy ? Number(yyyy) : today.y, month, day, h, minute);
  if (!yyyy && t.getTime() < now.getTime() - 24 * 3600_000) t = fromKyiv(today.y + 1, month, day, h, minute);
  return t;
}

const busy = (s: SocialPost["status"]) => s === "scheduled" || s === "publishing" || s === "published";

export function checkWindow(t: Date): void {
  const k = kyiv(t);
  const m = k.h * 60 + k.mi;
  if (m < APPROVAL.fromMinute || m > APPROVAL.toMinute) throw new UserError("failed-precondition", SMSG.window);
}

export function checkSlot(post: SocialPost, id: string, others: (SocialPost & { id: string })[]): void {
  checkWindow(post.scheduledAt);
  const t = post.scheduledAt.getTime();
  const day = dayKey(post.scheduledAt);
  const live = others.filter((o) => o.id !== id && busy(o.status));
  if (live.some((o) => Math.abs(o.scheduledAt.getTime() - t) < APPROVAL.gapMs)) throw new UserError("failed-precondition", SMSG.gap);
  if (!post.platforms.includes("instagram")) return;
  const sameDay = live.filter((o) => o.platforms.includes("instagram") && dayKey(o.scheduledAt) === day);
  if (post.kind === "video" && sameDay.filter((o) => o.kind === "video").length >= APPROVAL.reelsPerDay) throw new UserError("failed-precondition", SMSG.dayReels);
  if (post.kind === "story" && sameDay.filter((o) => o.kind === "story").length >= APPROVAL.storiesPerDay) throw new UserError("failed-precondition", SMSG.dayStories);
  if (sameDay.length >= APPROVAL.postsPerDay) throw new UserError("failed-precondition", SMSG.dayPosts);
}

function awaiting(p: SocialPost | null): SocialPost {
  if (!p) throw new UserError("not-found", SMSG.noPost);
  if (p.status === "rejected") throw new UserError("failed-precondition", SMSG.rejected);
  if (!AWAITING.includes(p.status)) throw new UserError("failed-precondition", SMSG.notAwaiting);
  return p;
}

async function synced(deps: SocialDeps, id: string, p: SocialPost | null): Promise<SocialPost> {
  if (p && deps.approval) await deps.approval.sync(id, p).catch((e) => deps.log("warn", "social: approval card failed", { id, error: String(e) }));
  return p!;
}

export async function approve(deps: SocialDeps, id: string, who: string): Promise<SocialPost> {
  const now = deps.now();
  const others = await deps.social.listPosts(80);
  const saved = await deps.social.mutatePost(id, (cur) => {
    const p = awaiting(cur);
    if (p.status === "expired" || p.scheduledAt.getTime() < now.getTime() + APPROVAL.minLeadMs) throw new UserError("failed-precondition", SMSG.pastApprove);
    if (p.source === "planner") checkSlot(p, id, others);
    return { ...p, status: "scheduled", approvedBy: who, updatedAt: now };
  });
  deps.log("info", "social: approved", { id, by: who });
  return synced(deps, id, saved);
}

export async function reject(deps: SocialDeps, id: string, who: string): Promise<SocialPost> {
  const now = deps.now();
  let files: string[] = [];
  const saved = await deps.social.mutatePost(id, (cur) => {
    const p = awaiting(cur);
    files = p.mediaDeleted ? [] : filesOf(p);
    return { ...p, status: "rejected", editedBy: who, updatedAt: now, mediaDeleted: true };
  });
  deps.log("info", "social: rejected", { id, by: who });
  if (files.length) await deps.media.remove(files).catch((e) => deps.log("warn", "social: media cleanup failed", { id, error: String(e) }));
  return synced(deps, id, saved);
}

export async function editAwaiting(deps: SocialDeps, id: string, change: { caption?: string; scheduledAt?: Date }, who: string): Promise<SocialPost> {
  const now = deps.now();
  const saved = await deps.social.mutatePost(id, (cur) => {
    const p = awaiting(cur);
    const next: SocialPost = { ...p, editedBy: who, updatedAt: now };
    if (change.caption !== undefined) {
      if (p.kind === "story") throw new UserError("invalid-argument", SMSG.storyText);
      next.caption = change.caption.replace(/\r\n/g, "\n").trim();
      if (!next.caption) throw new UserError("invalid-argument", SMSG.textEmpty);
    }
    if (change.scheduledAt) {
      if (change.scheduledAt.getTime() < now.getTime() + APPROVAL.minLeadMs || change.scheduledAt.getTime() > now.getTime() + LIMITS.aheadMs) throw new UserError("invalid-argument", SMSG.badTime);
      if (p.source === "planner") checkWindow(change.scheduledAt);
      next.scheduledAt = change.scheduledAt;
      next.status = "pending_approval";
    }
    checkTexts(next.kind, next.platforms, next.caption, next.threadsText);
    return next;
  });
  return synced(deps, id, saved);
}

export async function expireOverdue(deps: SocialDeps, id: string): Promise<void> {
  const now = deps.now();
  const saved = await deps.social.mutatePost(id, (cur) => (cur && cur.status === "pending_approval" && cur.scheduledAt.getTime() <= now.getTime() ? { ...cur, status: "expired", updatedAt: now } : null));
  if (saved) {
    deps.log("info", "social: draft expired", { id });
    await synced(deps, id, saved);
  }
}
