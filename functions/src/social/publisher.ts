import type { AccountApi, PublishApi, ReelsCover } from "./meta.js";
import { filesOf, PLATFORMS, SMSG, type Accounts, type Platform, type PlatformResult, type SocialAccount, type SocialDevice, type SocialPost, type TeamMember } from "./model.js";
import { expireOverdue } from "./approval.js";
import { pushFor, type PushMessage } from "./push.js";
import type { BotState } from "./telegram.js";

export interface SocialStore {
  getAccounts(): Promise<Accounts>;
  setAccount(p: Platform, a: SocialAccount | null): Promise<void>;
  /** Newest scheduledAt first. */
  listPosts(limit: number): Promise<(SocialPost & { id: string })[]>;
  /** Posts a tick should look at: scheduled ones whose time has come and publishing ones whose lease ran out. */
  listDue(now: Date): Promise<(SocialPost & { id: string })[]>;
  addPost(p: SocialPost): Promise<string>;
  /** Overwrites the post (the caller owns it through a lease). */
  savePost(id: string, p: SocialPost): Promise<void>;
  /**
   * Transactional read-modify-write. `fn` returns the new post, "delete", or null to leave it as is;
   * resolves the written post (null when skipped, deleted or missing). Errors thrown by `fn` propagate.
   */
  mutatePost(id: string, fn: (p: SocialPost | null) => SocialPost | "delete" | null): Promise<SocialPost | null>;
  getTeam(): Promise<TeamMember[]>;
  /** Transactional read-modify-write of the whole team; errors thrown by `fn` propagate. */
  mutateTeam(fn: (t: TeamMember[]) => TeamMember[]): Promise<TeamMember[]>;
  listDevices(): Promise<SocialDevice[]>;
  getBotState(): Promise<BotState | null>;
  setBotState(s: BotState | null): Promise<void>;
  setDevice(token: string, d: SocialDevice | null): Promise<void>;
}

export interface MediaStore {
  uploadUrl(path: string, contentType: string, ttlMs: number): Promise<string>;
  readUrl(path: string, ttlMs: number): Promise<string>;
  exists(path: string): Promise<boolean>;
  remove(paths: string[]): Promise<void>;
}

export interface ApprovalNotifier {
  sync(id: string, p: SocialPost): Promise<void>;
  ensureWebhook(): Promise<void>;
}

export interface SocialDeps {
  social: SocialStore;
  media: MediaStore;
  publishApi(p: Platform, a: SocialAccount): PublishApi;
  accountApi(p: Platform): AccountApi;
  now(): Date;
  sleep(ms: number): Promise<void>;
  approval?: ApprovalNotifier;
  log(level: "info" | "warn" | "error", message: string, data: Record<string, unknown>): void;
  /** Tells the team's phones that a post went out or failed; absent when APNs is not set up. */
  push?(m: PushMessage): Promise<void>;
}

export const TIMING = {
  /** A tick owns a claimed post this long; a crashed tick's post is picked up again after it. */
  leaseMs: 3 * 60_000,
  /** How long one tick keeps polling a post whose media Meta is still processing. */
  postBudgetMs: 50_000,
  /**
   * Meta asks to check a container's status about once a minute. A fresh photo is usually ready within
   * seconds, so a tick looks once more after this pause; after that the next tick (a minute later) checks.
   */
  recheckMs: 15_000,
  /** Meta processing longer than this fails the platform. */
  maxProcessMs: 30 * 60_000,
  /** Meta downloads the media while creating the container; the link only has to live that long. */
  urlTtlMs: 2 * 3600_000,
  refreshEveryMs: 5 * 24 * 3600_000,
};

const final = (r: PlatformResult | undefined) => r?.state === "published" || r?.state === "failed";
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);

export function isDue(p: SocialPost, now: Date): boolean {
  if (p.status === "scheduled") return p.scheduledAt.getTime() <= now.getTime();
  if (p.status === "publishing") return !p.leaseUntil || p.leaseUntil.getTime() <= now.getTime();
  return false;
}

/** Runs every minute: publishes due posts, one at a time, until the deadline. */
export async function runSocialTick(deps: SocialDeps, deadline: Date, checkTokens: boolean): Promise<void> {
  if (checkTokens) {
    await refreshTokens(deps);
    if (deps.approval) await deps.approval.ensureWebhook().catch((e) => deps.log("warn", "social: approval webhook failed", { error: errText(e) }));
  }
  const all = (await deps.social.listDue(deps.now())).sort((a, b) => a.scheduledAt.getTime() - b.scheduledAt.getTime());
  for (const p of all.filter((x) => x.status === "pending_approval")) await expireOverdue(deps, p.id);
  const due = all.filter((x) => x.status === "scheduled" || x.status === "publishing");
  for (const p of due) {
    if (deps.now().getTime() + TIMING.postBudgetMs > deadline.getTime()) break;
    const claimed = await deps.social.mutatePost(p.id, (cur) => {
      const now = deps.now();
      if (!cur || !isDue(cur, now)) return null;
      return { ...cur, status: "publishing", leaseUntil: new Date(now.getTime() + TIMING.leaseMs) };
    });
    if (claimed) await processPost(p.id, claimed, deps);
  }
}

async function processPost(id: string, claimed: SocialPost, deps: SocialDeps): Promise<void> {
  const accounts = await deps.social.getAccounts();
  const started = deps.now().getTime();
  let post = claimed;
  const save = async (platform: Platform, r: PlatformResult) => {
    post = { ...post, results: { ...post.results, [platform]: r } };
    await deps.social.savePost(id, post);
  };

  for (let waits = 0; ; ) {
    let waiting = false;
    for (const platform of post.platforms) {
      const r = post.results[platform] ?? { state: "pending" };
      if (final(r)) continue;
      const account = accounts[platform];
      if (!account) {
        await save(platform, { state: "failed", error: SMSG.notConnected(platform) });
        continue;
      }
      try {
        const out = await step(post, platform, r, deps.publishApi(platform, account), deps, (x) => save(platform, x));
        if (out.wait) waiting = true;
        await save(platform, out.result);
        if (out.result.state === "published") deps.log("info", "social: published", { id, platform, mediaId: out.result.mediaId });
      } catch (e) {
        deps.log("warn", "social: platform failed", { id, platform, error: errText(e) });
        await save(platform, { state: "failed", error: errText(e) });
      }
    }
    if (post.platforms.every((p) => final(post.results[p]))) break;
    if (deps.now().getTime() - started > TIMING.postBudgetMs) break;
    if (!waiting) waits = 0; // a new container (e.g. a carousel after its items) gets its own re-check
    else if (++waits > 1) break;
    else await deps.sleep(TIMING.recheckMs);
  }

  const now = deps.now();
  const done = post.platforms.every((p) => final(post.results[p]));
  if (!done) {
    // Release the lease so the next tick continues polling.
    await deps.social.savePost(id, { ...post, leaseUntil: now });
    return;
  }
  const allOk = post.platforms.every((p) => post.results[p]?.state === "published");
  let out: SocialPost = { ...post, leaseUntil: undefined, status: allOk ? "published" : "failed", updatedAt: now };
  if (post.platforms.some((p) => post.results[p]?.state === "published")) out.publishedAt = post.publishedAt ?? now;
  if (allOk && !post.mediaDeleted && filesOf(post).length) {
    try {
      await deps.media.remove(filesOf(post));
      out = { ...out, mediaDeleted: true };
    } catch (e) {
      deps.log("warn", "social: media cleanup failed", { id, error: errText(e) });
    }
  }
  await deps.social.savePost(id, out);
  if (deps.push) await deps.push(pushFor(id, out)).catch((e) => deps.log("warn", "social: push failed", { id, error: errText(e) }));
}

/** One move of a platform's state machine: create containers → wait for Meta → publish. */
async function step(
  post: SocialPost,
  platform: Platform,
  r: PlatformResult,
  api: PublishApi,
  deps: SocialDeps,
  persist: (r: PlatformResult) => Promise<void>,
): Promise<{ result: PlatformResult; wait?: boolean }> {
  const now = deps.now();
  const fail = (error: string) => ({ result: { state: "failed" as const, error } });
  if (r.publishing) return fail("Невідомо, чи вийшла публікація (збій під час публікації). Перевірте акаунт, перш ніж повторювати.");
  const startedAt = r.startedAt ?? now;
  if (now.getTime() - startedAt.getTime() > TIMING.maxProcessMs) return fail("Meta обробляла медіа понад 30 хвилин. Спробуйте ще раз або коротше відео.");
  const text = platform === "threads" ? (post.threadsText ?? post.caption) : post.caption;
  const withUrl = async (i: number) => ({ ...post.media[i], url: await deps.media.readUrl(post.media[i].path, TIMING.urlTtlMs) });

  if (!r.containerId) {
    if (post.kind !== "carousel") {
      const item = post.media.length ? await withUrl(0) : undefined;
      const cover: ReelsCover | undefined =
        post.kind !== "video" ? undefined
        : post.coverPath ? { url: await deps.media.readUrl(post.coverPath, TIMING.urlTtlMs) }
        : post.coverOffsetMs !== undefined ? { offsetMs: post.coverOffsetMs }
        : undefined;
      return { result: { state: "processing", startedAt, containerId: await api.single(post.kind, item, text, cover) } };
    }
    if (!r.children) {
      const children: string[] = [];
      for (let i = 0; i < post.media.length; i++) children.push(await api.carouselItem(await withUrl(i)));
      return { result: { state: "processing", startedAt, children } };
    }
    // Check every item in one pass, so each container is looked at the same few times a minute.
    let pending = false;
    for (const c of r.children) {
      const s = await api.status(c);
      if (s.code === "error") return fail(s.message);
      if (s.code === "wait") pending = true;
    }
    if (pending) return { result: { ...r, startedAt }, wait: true };
    return { result: { ...r, state: "processing", startedAt, containerId: await api.carousel(r.children, text) } };
  }

  const s = await api.status(r.containerId);
  if (s.code === "error") return fail(s.message);
  if (s.code === "wait") return { result: r, wait: true };
  await persist({ ...r, publishing: true });
  const mediaId = await api.publish(r.containerId);
  const permalink = await api.permalink(mediaId).catch(() => undefined);
  return { result: { state: "published", mediaId, ...(permalink ? { permalink } : {}) } };
}

/** Long-lived tokens live 60 days; they are extended every 5 days (checked hourly). */
export async function refreshTokens(deps: SocialDeps): Promise<void> {
  const accounts = await deps.social.getAccounts();
  const now = deps.now();
  for (const p of PLATFORMS) {
    const a = accounts[p];
    if (!a || now.getTime() - a.refreshedAt.getTime() < TIMING.refreshEveryMs) continue;
    try {
      const r = await deps.accountApi(p).refresh(a.token, a.host);
      await deps.social.setAccount(p, {
        userId: a.userId,
        username: a.username,
        ...(a.host ? { host: a.host } : {}),
        connectedAt: a.connectedAt,
        token: r.token,
        refreshedAt: now,
        ...(r.expiresInSec ? { expiresAt: new Date(now.getTime() + r.expiresInSec * 1000) } : {}),
      });
      deps.log("info", "social: token refreshed", { platform: p });
    } catch (e) {
      // Retried next hour; the app shows the error in Settings.
      deps.log("warn", "social: token refresh failed", { platform: p, error: errText(e) });
      await deps.social.setAccount(p, { ...a, refreshError: errText(e) });
    }
  }
}
