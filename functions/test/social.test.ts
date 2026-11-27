import { describe, expect, it } from "vitest";
import type { AccountApi, ContainerStatus, PublishApi } from "../src/social/meta.js";
import { validatePost, type Accounts, type Platform, type SocialAccount, type SocialDevice, type SocialPost, type TeamMember } from "../src/social/model.js";
import { refreshTokens, runSocialTick, TIMING, type MediaStore, type SocialDeps, type SocialStore } from "../src/social/publisher.js";
import { pushFor, type PushMessage } from "../src/social/push.js";
import { socialAction, type SocialActionDeps } from "../src/social/service.js";
import { handleApprovalUpdate, TelegramApproval, webhookSecret, type BotState } from "../src/social/telegram.js";
import { kyivLabel, parseKyivTime } from "../src/social/approval.js";
import { salesSummary } from "../src/social/sales.js";
import { MemoryStore } from "./fakes.js";

const NOW = new Date("2026-11-02T10:00:00Z");
const MIN = 60_000;
const DRAFT = "0123456789abcdef";
const PIN = "4321";
const IP = "ip";
const THUMB = "/9j/4AAQSkZJRg==";

class MemorySocial implements SocialStore {
  accounts: Accounts = {};
  posts = new Map<string, SocialPost>();
  team: TeamMember[] = [];
  devices = new Map<string, SocialDevice>();
  botState: BotState | null = null;
  seq = 0;
  async getBotState() {
    return this.botState ? structuredClone(this.botState) : null;
  }
  async setBotState(st: BotState | null) {
    this.botState = st ? structuredClone(st) : null;
  }
  async listDevices() {
    return [...this.devices.values()];
  }
  async setDevice(token: string, d: SocialDevice | null) {
    if (d) this.devices.set(token, d);
    else this.devices.delete(token);
  }
  async getTeam() {
    return structuredClone(this.team);
  }
  async mutateTeam(fn: (t: TeamMember[]) => TeamMember[]) {
    this.team = structuredClone(fn(structuredClone(this.team)));
    return structuredClone(this.team);
  }
  async getAccounts() {
    return structuredClone(this.accounts);
  }
  async setAccount(p: Platform, a: SocialAccount | null) {
    if (a) this.accounts[p] = a;
    else delete this.accounts[p];
  }
  async listPosts(limit: number) {
    return [...this.posts].map(([id, p]) => ({ ...structuredClone(p), id })).sort((a, b) => b.scheduledAt.getTime() - a.scheduledAt.getTime()).slice(0, limit);
  }
  async listDue(now: Date) {
    return [...this.posts]
      .filter(([, p]) => {
        const due = p.status === "scheduled" || p.status === "pending_approval" ? p.scheduledAt : p.status === "publishing" ? (p.leaseUntil ?? p.scheduledAt) : null;
        return due !== null && due.getTime() <= now.getTime();
      })
      .map(([id, p]) => ({ ...structuredClone(p), id }));
  }
  async addPost(p: SocialPost) {
    const id = `p${++this.seq}`;
    this.posts.set(id, structuredClone(p));
    return id;
  }
  async savePost(id: string, p: SocialPost) {
    this.posts.set(id, structuredClone(p));
  }
  async mutatePost(id: string, fn: (p: SocialPost | null) => SocialPost | "delete" | null) {
    const cur = this.posts.get(id);
    const next = fn(cur ? structuredClone(cur) : null);
    if (next === null) return null;
    if (next === "delete") {
      this.posts.delete(id);
      return null;
    }
    this.posts.set(id, structuredClone(next));
    return next;
  }
}

class FakeMedia implements MediaStore {
  files = new Set<string>();
  removed: string[] = [];
  async uploadUrl(path: string, contentType: string) {
    return `https://up/${path}?ct=${contentType}`;
  }
  async readUrl(path: string) {
    return `https://read/${path}`;
  }
  async exists(path: string) {
    return this.files.has(path);
  }
  async remove(paths: string[]) {
    this.removed.push(...paths);
    for (const p of paths) this.files.delete(p);
  }
}

/** Meta stand-in: containers become ready after `readyAfter` status checks. */
class FakeMeta implements PublishApi {
  calls: string[] = [];
  readyAfter = 0;
  checks = new Map<string, number>();
  failOn?: string;
  statusError?: string;
  n = 0;
  constructor(readonly name: Platform) {}
  private id(what: string) {
    if (this.failOn === what) throw new Error(`${this.name} rejected ${what}`);
    this.calls.push(what);
    return `${this.name}-${what}-${++this.n}`;
  }
  async single(kind: string, item: { url: string } | undefined, text: string, cover?: { url?: string; offsetMs?: number }) {
    return this.id(`single:${kind}:${item?.url ?? "-"}:${text}${cover ? `:cover=${cover.url ?? cover.offsetMs}` : ""}`);
  }
  async carouselItem(item: { url: string }) {
    return this.id(`item:${item.url}`);
  }
  async carousel(children: string[], text: string) {
    return this.id(`carousel:${children.length}:${text}`);
  }
  async status(id: string): Promise<ContainerStatus> {
    if (this.statusError) return { code: "error", message: this.statusError };
    const n = (this.checks.get(id) ?? 0) + 1;
    this.checks.set(id, n);
    return n > this.readyAfter ? { code: "ready" } : { code: "wait" };
  }
  async publish(id: string) {
    if (this.failOn === "publish") throw new Error("publish exploded");
    this.calls.push(`publish:${id}`);
    return `${this.name}-media`;
  }
  async permalink() {
    return `https://${this.name}/p/1`;
  }
}

const account = (username: string): SocialAccount => ({ token: `tok-${username}`, userId: "17841", username, connectedAt: NOW, refreshedAt: NOW });

function setup() {
  let now = NOW.getTime();
  const social = new MemorySocial();
  social.accounts = { instagram: account("donutsclub"), threads: account("donutsclub") };
  const media = new FakeMedia();
  const meta = { instagram: new FakeMeta("instagram"), threads: new FakeMeta("threads") };
  const refreshed: string[] = [];
  const pushes: PushMessage[] = [];
  const accountApi = (p: Platform): AccountApi => ({
    async me(token) {
      if (token.startsWith("bad")) throw new Error("Invalid OAuth access token");
      return { userId: `${p}-id`, username: `dc_${p}` };
    },
    async refresh(token) {
      refreshed.push(p);
      if (token.includes("dead")) throw new Error("Session expired");
      return { token: `${token}+`, expiresInSec: 5_184_000 };
    },
  });
  const deps: SocialActionDeps = {
    social,
    media,
    publishApi: (p) => meta[p],
    accountApi,
    now: () => new Date(now),
    sleep: async (ms) => {
      now += ms;
    },
    log: () => {},
    push: async (m) => {
      pushes.push(m);
    },
    store: new MemoryStore(),
  };
  const tick = (checkTokens = false) => runSocialTick(deps as SocialDeps, new Date(now + 5 * MIN), checkTokens);
  const advance = (ms: number) => (now += ms);
  return { deps, social, media, meta, tick, advance, refreshed, pushes };
}

function post(over: Partial<SocialPost> = {}): SocialPost {
  return {
    kind: "image",
    platforms: ["instagram", "threads"],
    caption: "Нові пончики з фісташкою 🍩",
    media: [{ path: `social/${DRAFT}/0.jpg`, kind: "image" }],
    scheduledAt: NOW,
    status: "scheduled",
    results: {},
    createdAt: NOW,
    updatedAt: NOW,
    ...over,
  };
}

describe("validatePost", () => {
  const ok = { kind: "image", platforms: ["threads", "instagram"], caption: " Привіт \r\n", media: [{ path: `social/${DRAFT}/0.jpg`, kind: "image" }], scheduledAt: NOW.toISOString() };

  it("accepts a photo post and orders platforms", () => {
    expect(validatePost({ ...ok, thumb: THUMB }, DRAFT, NOW)).toEqual({
      kind: "image",
      platforms: ["instagram", "threads"],
      caption: "Привіт",
      media: [{ path: `social/${DRAFT}/0.jpg`, kind: "image" }],
      thumb: THUMB,
      scheduledAt: NOW,
    });
  });

  it("keeps the Threads text only when Threads is chosen", () => {
    expect(validatePost({ ...ok, threadsText: "Коротко" }, DRAFT, NOW).threadsText).toBe("Коротко");
    expect(validatePost({ ...ok, platforms: ["instagram"], threadsText: "Коротко" }, DRAFT, NOW).threadsText).toBeUndefined();
  });

  it("accepts a text-only Threads post and a 10-item carousel", () => {
    expect(validatePost({ kind: "text", platforms: ["threads"], caption: "Сьогодні до 22:00", media: [], scheduledAt: NOW.toISOString() }, DRAFT, NOW).kind).toBe("text");
    const media = Array.from({ length: 10 }, (_, i) => ({ path: `social/${DRAFT}/${i}.${i % 2 ? "mp4" : "jpg"}`, kind: i % 2 ? "video" : "image" }));
    expect(validatePost({ ...ok, kind: "carousel", media }, DRAFT, NOW).media).toHaveLength(10);
  });

  it.each([
    ["unknown kind", { kind: "reel" }],
    ["no platforms", { platforms: [] }],
    ["story to Threads", { kind: "story" }],
    ["text to Instagram", { kind: "text", media: [] }],
    ["another draft's media", { media: [{ path: "social/ffffffffffffffff/0.jpg", kind: "image" }] }],
    ["kind mismatch", { media: [{ path: `social/${DRAFT}/0.jpg`, kind: "video" }] }],
    ["traversal", { media: [{ path: `social/${DRAFT}/../x.jpg`, kind: "image" }] }],
    ["two photos as a photo post", { media: [{ path: `social/${DRAFT}/0.jpg`, kind: "image" }, { path: `social/${DRAFT}/1.jpg`, kind: "image" }] }],
    ["one-item carousel", { kind: "carousel" }],
    ["long caption", { caption: "x".repeat(2201) }],
    ["long Threads text", { caption: "x".repeat(501) }],
    ["past time", { scheduledAt: new Date(NOW.getTime() - 11 * MIN).toISOString() }],
    ["too far ahead", { scheduledAt: new Date(NOW.getTime() + 61 * 24 * 60 * MIN).toISOString() }],
    ["non-JPEG thumb", { thumb: "iVBORw0KGgo=" }],
    ["a cover on a photo post", { coverOffsetMs: 1000 }],
  ])("rejects %s", (_name, over) => {
    expect(() => validatePost({ ...ok, ...over }, DRAFT, NOW)).toThrow(expect.objectContaining({ code: "invalid-argument" }));
  });

  const reels = { ...ok, kind: "video", media: [{ path: `social/${DRAFT}/0.mp4`, kind: "video" }] };

  it("takes a Reels cover as an uploaded photo or a moment of the video", () => {
    expect(validatePost({ ...reels, coverPath: `social/${DRAFT}/1.jpg` }, DRAFT, NOW)).toMatchObject({ coverPath: `social/${DRAFT}/1.jpg` });
    expect(validatePost({ ...reels, coverOffsetMs: 2500 }, DRAFT, NOW)).toMatchObject({ coverOffsetMs: 2500 });
    expect(validatePost({ ...reels, coverPath: null, coverOffsetMs: null }, DRAFT, NOW)).not.toHaveProperty("coverPath");
  });

  it.each([
    ["both kinds of cover", { coverPath: `social/${DRAFT}/1.jpg`, coverOffsetMs: 0 }],
    ["another draft's cover", { coverPath: "social/ffffffffffffffff/1.jpg" }],
    ["a video as the cover", { coverPath: `social/${DRAFT}/1.mp4` }],
    ["the video itself as the cover", { coverPath: `social/${DRAFT}/0.mp4` }],
    ["a negative moment", { coverOffsetMs: -1 }],
    ["a fractional moment", { coverOffsetMs: 1.5 }],
    ["a moment past 15 minutes", { coverOffsetMs: 15 * 60_000 + 1 }],
  ])("rejects a Reels cover: %s", (_name, over) => {
    expect(() => validatePost({ ...reels, ...over }, DRAFT, NOW)).toThrow(expect.objectContaining({ code: "invalid-argument", message: "Обкладинка буває лише в Reels — оберіть її ще раз." }));
  });
});

describe("runSocialTick", () => {
  it("publishes a due photo to both platforms and deletes the original", async () => {
    const { social, media, meta, tick } = setup();
    media.files.add(`social/${DRAFT}/0.jpg`);
    const id = await social.addPost(post());
    await social.addPost(post({ scheduledAt: new Date(NOW.getTime() + 30 * MIN) }));
    await tick();

    const p = social.posts.get(id)!;
    expect(p.status).toBe("published");
    expect(p.results.instagram).toEqual({ state: "published", mediaId: "instagram-media", permalink: "https://instagram/p/1" });
    expect(p.results.threads?.state).toBe("published");
    expect(meta.instagram.calls[0]).toBe(`single:image:https://read/social/${DRAFT}/0.jpg:Нові пончики з фісташкою 🍩`);
    expect(media.removed).toEqual([`social/${DRAFT}/0.jpg`]);
    expect(p.mediaDeleted).toBe(true);
    expect(p.publishedAt).toEqual(NOW);
    expect(social.posts.get("p2")!.status).toBe("scheduled");
  });

  it("sends the Threads text to Threads and the caption to Instagram", async () => {
    const { social, meta, tick } = setup();
    await social.addPost(post({ threadsText: "Коротше для Threads" }));
    await tick();
    expect(meta.threads.calls[0]).toContain(":Коротше для Threads");
    expect(meta.instagram.calls[0]).toContain(":Нові пончики");
  });

  it("keeps polling a video Meta is still processing across ticks", async () => {
    const { social, meta, tick, advance } = setup();
    meta.instagram.readyAfter = 2; // a tick checks twice at most, Meta asks for about once a minute
    const id = await social.addPost(post({ kind: "video", platforms: ["instagram"], media: [{ path: `social/${DRAFT}/0.mp4`, kind: "video" }] }));
    await tick();
    let p = social.posts.get(id)!;
    expect(p.status).toBe("publishing");
    expect(p.results.instagram?.state).toBe("processing");
    expect(meta.instagram.calls.filter((c) => c.startsWith("single"))).toHaveLength(1);
    expect([...meta.instagram.checks.values()]).toEqual([2]);

    advance(MIN);
    await tick();
    p = social.posts.get(id)!;
    expect(p.status).toBe("published");
    expect(meta.instagram.calls.filter((c) => c.startsWith("single"))).toHaveLength(1); // container reused
  });

  it("gives Reels their cover and deletes the cover with the video", async () => {
    const { social, media, meta, tick } = setup();
    const video = { path: `social/${DRAFT}/0.mp4`, kind: "video" as const };
    const id = await social.addPost(post({ kind: "video", media: [video], coverPath: `social/${DRAFT}/1.jpg` }));
    await tick();
    expect(social.posts.get(id)!.status).toBe("published");
    expect(meta.instagram.calls[0]).toBe(`single:video:https://read/social/${DRAFT}/0.mp4:Нові пончики з фісташкою 🍩:cover=https://read/social/${DRAFT}/1.jpg`);
    expect(media.removed).toEqual([`social/${DRAFT}/0.mp4`, `social/${DRAFT}/1.jpg`]);

    const framed = await social.addPost(post({ kind: "video", platforms: ["instagram"], media: [video], coverOffsetMs: 3200 }));
    await tick();
    expect(social.posts.get(framed)!.status).toBe("published");
    expect(meta.instagram.calls.at(-2)).toBe(`single:video:https://read/social/${DRAFT}/0.mp4:Нові пончики з фісташкою 🍩:cover=3200`);
  });

  it("does not touch a post another tick holds", async () => {
    const { social, meta, tick } = setup();
    await social.addPost(post({ status: "publishing", leaseUntil: new Date(NOW.getTime() + MIN) }));
    await tick();
    expect(meta.instagram.calls).toEqual([]);
  });

  it("builds a carousel from item containers once they are ready", async () => {
    const { social, meta, tick } = setup();
    meta.threads.readyAfter = 1;
    const media = [0, 1, 2].map((i) => ({ path: `social/${DRAFT}/${i}.jpg`, kind: "image" as const }));
    const id = await social.addPost(post({ kind: "carousel", media }));
    await tick();
    expect(social.posts.get(id)!.status).toBe("published");
    expect(meta.threads.calls.filter((c) => c.startsWith("item:"))).toHaveLength(3);
    expect(meta.threads.calls).toContain("carousel:3:Нові пончики з фісташкою 🍩");
  });

  it("fails one platform without stopping the other, and «now» retries only the failed one", async () => {
    const { deps, social, media, meta, tick, advance } = setup();
    media.files.add(`social/${DRAFT}/0.jpg`);
    meta.threads.failOn = `single:image:https://read/social/${DRAFT}/0.jpg:Нові пончики з фісташкою 🍩`;
    const id = await social.addPost(post());
    await tick();
    let p = social.posts.get(id)!;
    expect(p.status).toBe("failed");
    expect(p.results.instagram?.state).toBe("published");
    expect(p.results.threads).toMatchObject({ state: "failed", error: expect.stringContaining("threads rejected") });
    expect(media.removed).toEqual([]); // kept for the retry

    meta.threads.failOn = undefined;
    advance(MIN);
    await socialAction({ pin: PIN, action: "now", id }, IP, PIN, deps);
    await tick();
    p = social.posts.get(id)!;
    expect(p.status).toBe("published");
    expect(meta.instagram.calls.filter((c) => c.startsWith("publish"))).toHaveLength(1);
    expect(media.removed).toEqual([`social/${DRAFT}/0.jpg`]);
  });

  it("reports Meta's processing error", async () => {
    const { social, meta, tick } = setup();
    meta.instagram.statusError = "The video's aspect ratio is not supported";
    const id = await social.addPost(post({ platforms: ["instagram"] }));
    await tick();
    expect(social.posts.get(id)!.results.instagram).toEqual({ state: "failed", error: "The video's aspect ratio is not supported" });
  });

  it("never publishes twice after a crash mid-publish", async () => {
    const { social, meta, tick } = setup();
    const id = await social.addPost(
      post({ platforms: ["instagram"], status: "publishing", leaseUntil: NOW, results: { instagram: { state: "processing", containerId: "c1", publishing: true, startedAt: NOW } } }),
    );
    await tick();
    expect(social.posts.get(id)!.results.instagram).toMatchObject({ state: "failed", error: expect.stringContaining("Невідомо") });
    expect(meta.instagram.calls).toEqual([]);
  });

  it("gives up when Meta processes longer than 30 minutes", async () => {
    const { social, meta, tick } = setup();
    meta.instagram.readyAfter = 1e9;
    const startedAt = new Date(NOW.getTime() - TIMING.maxProcessMs - 1);
    const id = await social.addPost(post({ platforms: ["instagram"], results: { instagram: { state: "processing", containerId: "c1", startedAt } } }));
    await tick();
    expect(social.posts.get(id)!.status).toBe("failed");
  });

  it("fails a platform that was disconnected", async () => {
    const { social, tick } = setup();
    delete social.accounts.threads;
    const id = await social.addPost(post());
    await tick();
    expect(social.posts.get(id)!.results.threads).toEqual({ state: "failed", error: "Підключіть Threads у налаштуваннях." });
  });
});

describe("refreshTokens", () => {
  it("extends tokens older than 5 days and records failures", async () => {
    const { deps, social, refreshed } = setup();
    const old = new Date(NOW.getTime() - 6 * 24 * 60 * MIN);
    social.accounts.instagram = { ...account("dc"), refreshedAt: old };
    social.accounts.threads = { ...account("dc"), token: "tok-dead", refreshedAt: old };
    await refreshTokens(deps);
    expect(refreshed).toEqual(["instagram", "threads"]);
    expect(social.accounts.instagram).toMatchObject({ token: "tok-dc+", refreshedAt: NOW, expiresAt: new Date(NOW.getTime() + 5_184_000_000) });
    expect(social.accounts.threads).toMatchObject({ token: "tok-dead", refreshError: "Session expired", refreshedAt: old });

    refreshed.length = 0;
    social.accounts.instagram.refreshedAt = NOW;
    delete social.accounts.threads;
    await refreshTokens(deps);
    expect(refreshed).toEqual([]);
  });
});

describe("pushes", () => {
  it("tells the team when a post has gone out or failed", async () => {
    const { social, media, tick, pushes } = setup();
    media.files.add(`social/${DRAFT}/0.jpg`);
    social.posts.set("a", post({ platforms: ["instagram"] }));
    await tick();
    expect(pushes).toEqual([{ postId: "a", title: "Фото опубліковано в Instagram", body: "Нові пончики з фісташкою 🍩" }]);

    const failed = pushFor("b", post({ kind: "story", caption: "", platforms: ["instagram"], status: "failed", results: { instagram: { state: "failed", error: "Media expired" } } }));
    expect(failed).toEqual({ postId: "b", title: "Сторіс не вийшло в Instagram", body: "Media expired" });
  });

  it("registers and forgets a phone", async () => {
    const { deps, social } = setup();
    const token = "ab".repeat(32);
    await socialAction({ pin: PIN, action: "registerDevice", token: token.toUpperCase(), env: "sandbox" }, IP, PIN, deps);
    expect([...social.devices.values()]).toMatchObject([{ token, env: "sandbox", memberName: "Власник" }]);
    await expect(socialAction({ pin: PIN, action: "registerDevice", token: "xyz" }, IP, PIN, deps)).rejects.toMatchObject({ code: "invalid-argument" });
    await socialAction({ pin: PIN, action: "unregisterDevice", token }, IP, PIN, deps);
    expect(social.devices.size).toBe(0);
  });
});

describe("socialAction", () => {
  const create = (over: Record<string, unknown> = {}) => ({
    pin: PIN,
    action: "create",
    draftId: DRAFT,
    post: { kind: "image", platforms: ["instagram", "threads"], caption: "Пончик дня", media: [{ path: `social/${DRAFT}/0.jpg`, kind: "image" }], scheduledAt: new Date(NOW.getTime() + 60 * MIN).toISOString(), ...over },
  });

  it("checks the PIN and locks out after repeated failures", async () => {
    const { deps } = setup();
    await expect(socialAction({ pin: "0000", action: "login" }, IP, PIN, deps)).rejects.toMatchObject({ code: "failed-precondition" });
    await expect(socialAction({ pin: PIN, action: "login" }, IP, "", deps)).rejects.toMatchObject({ code: "failed-precondition" });
    for (let i = 0; i < 8; i++) await socialAction({ pin: "1", action: "login" }, IP, PIN, deps).catch(() => {});
    await expect(socialAction({ pin: PIN, action: "login" }, IP, PIN, deps)).rejects.toMatchObject({ code: "resource-exhausted" });
  });

  it("logs in and shows connected accounts without tokens", async () => {
    const { deps } = setup();
    const r = await socialAction({ pin: PIN, action: "login" }, IP, PIN, deps);
    expect(r).toEqual({ ok: true, me: { name: "Власник", role: "admin" }, accounts: { instagram: { username: "donutsclub" }, threads: { username: "donutsclub" } } });
    expect(JSON.stringify(r)).not.toContain("tok-");
  });

  it("gives team members personal PINs, roles and their name on posts", async () => {
    const { deps, social, media } = setup();
    media.files.add(`social/${DRAFT}/0.jpg`);
    const add = (name: string, role: string) => socialAction({ pin: PIN, action: "addMember", name, role }, IP, PIN, deps) as Promise<{ pin: string; members: { id: string; name: string; role: string }[] }>;
    const ed = await add(" Оля  Смм ", "editor");
    expect(ed.pin).toMatch(/^\d{6}$/);
    expect(ed.members).toMatchObject([{ name: "Оля Смм", role: "editor" }]);
    expect(JSON.stringify(social.team)).not.toContain(ed.pin);
    await expect(add("оля смм", "viewer")).rejects.toMatchObject({ code: "invalid-argument" });
    await expect(add("Хтось", "admin")).rejects.toMatchObject({ code: "invalid-argument" });
    const vw = await add("Перевірка", "viewer");

    expect(await socialAction({ pin: ed.pin, action: "login" }, IP, PIN, deps)).toMatchObject({ me: { name: "Оля Смм", role: "editor" } });
    const { id } = (await socialAction({ ...create(), pin: ed.pin }, IP, PIN, deps)) as { id: string };
    await socialAction({ pin: PIN, action: "update", id, caption: "Інший текст" }, IP, PIN, deps);
    const list = (await socialAction({ pin: vw.pin, action: "posts" }, IP, PIN, deps)) as { items: { createdBy?: string; editedBy?: string }[] };
    expect(list.items[0]).toMatchObject({ createdBy: "Оля Смм", editedBy: "Власник" });

    await expect(socialAction({ pin: vw.pin, action: "remove", id }, IP, PIN, deps)).rejects.toMatchObject({ code: "permission-denied" });
    await expect(socialAction({ pin: ed.pin, action: "disconnect", platform: "instagram" }, IP, PIN, deps)).rejects.toMatchObject({ code: "permission-denied" });
    await expect(socialAction({ pin: ed.pin, action: "team" }, IP, PIN, deps)).rejects.toMatchObject({ code: "permission-denied" });

    const edId = ed.members[0].id;
    const reset = (await socialAction({ pin: PIN, action: "resetPin", id: edId }, IP, PIN, deps)) as { pin: string };
    await expect(socialAction({ pin: ed.pin, action: "login" }, IP, PIN, deps)).rejects.toMatchObject({ code: "failed-precondition" });
    await socialAction({ pin: reset.pin, action: "login" }, IP, PIN, deps);
    await socialAction({ pin: PIN, action: "removeMember", id: edId }, IP, PIN, deps);
    await expect(socialAction({ pin: reset.pin, action: "login" }, IP, PIN, deps)).rejects.toMatchObject({ code: "failed-precondition" });
    expect(((await socialAction({ pin: PIN, action: "team" }, IP, PIN, deps)) as { members: unknown[] }).members).toHaveLength(1);
  });

  it("hands out upload links in a fresh draft", async () => {
    const { deps } = setup();
    const r = (await socialAction({ pin: PIN, action: "upload", files: ["image", "video"] }, IP, PIN, deps)) as { draftId: string; files: { path: string; contentType: string }[] };
    expect(r.draftId).toMatch(/^[0-9a-f]{16}$/);
    expect(r.files.map((f) => [f.path, f.contentType])).toEqual([
      [`social/${r.draftId}/0.jpg`, "image/jpeg"],
      [`social/${r.draftId}/1.mp4`, "video/mp4"],
    ]);
    await expect(socialAction({ pin: PIN, action: "upload", files: ["pdf"] }, IP, PIN, deps)).rejects.toMatchObject({ code: "invalid-argument" });
  });

  it("schedules a post only when its media were uploaded and accounts are connected", async () => {
    const { deps, social, media } = setup();
    await expect(socialAction(create(), IP, PIN, deps)).rejects.toMatchObject({ code: "invalid-argument" });
    media.files.add(`social/${DRAFT}/0.jpg`);
    const { id } = (await socialAction(create({ thumb: THUMB }), IP, PIN, deps)) as { id: string };
    expect(social.posts.get(id)).toMatchObject({ status: "scheduled", caption: "Пончик дня", thumb: THUMB });

    const reels = { kind: "video", media: [{ path: `social/${DRAFT}/1.mp4`, kind: "video" }], coverPath: `social/${DRAFT}/2.jpg` };
    media.files.add(`social/${DRAFT}/1.mp4`);
    await expect(socialAction(create(reels), IP, PIN, deps)).rejects.toMatchObject({ code: "invalid-argument" });
    media.files.add(`social/${DRAFT}/2.jpg`);
    const r = (await socialAction(create(reels), IP, PIN, deps)) as { id: string };
    expect(social.posts.get(r.id)).toMatchObject({ kind: "video", coverPath: `social/${DRAFT}/2.jpg` });

    delete social.accounts.threads;
    await expect(socialAction(create(), IP, PIN, deps)).rejects.toMatchObject({ code: "failed-precondition", message: "Підключіть Threads у налаштуваннях." });
  });

  it("lists posts newest first without internals", async () => {
    const { deps, social } = setup();
    await social.addPost(post({ results: { instagram: { state: "processing", containerId: "secret-container" } } }));
    await social.addPost(post({ scheduledAt: new Date(NOW.getTime() + MIN) }));
    const r = (await socialAction({ pin: PIN, action: "posts" }, IP, PIN, deps)) as { items: { id: string; results: object }[] };
    expect(r.items.map((i) => i.id)).toEqual(["p2", "p1"]);
    expect(JSON.stringify(r)).not.toContain("secret-container");
    expect(JSON.stringify(r)).not.toContain("social/");
  });

  it("edits texts and time of a scheduled post, but not of a published one", async () => {
    const { deps, social } = setup();
    const id = await social.addPost(post());
    const at = new Date(NOW.getTime() + 120 * MIN).toISOString();
    const v = await socialAction({ pin: PIN, action: "update", id, caption: "Новий текст", threadsText: "Для Threads", scheduledAt: at, platforms: ["instagram"] }, IP, PIN, deps);
    expect(v).toMatchObject({ caption: "Новий текст", threadsText: "Для Threads", scheduledAt: at, platforms: ["instagram"] });
    await expect(socialAction({ pin: PIN, action: "update", id, caption: "x".repeat(2201) }, IP, PIN, deps)).rejects.toMatchObject({ code: "invalid-argument" });

    const done = await social.addPost(post({ status: "published" }));
    await expect(socialAction({ pin: PIN, action: "update", id: done, caption: "x" }, IP, PIN, deps)).rejects.toMatchObject({ code: "failed-precondition" });
    await expect(socialAction({ pin: PIN, action: "update", id: "nope", caption: "x" }, IP, PIN, deps)).rejects.toMatchObject({ code: "not-found" });
  });

  it("removes a post with its media, but not while it is publishing", async () => {
    const { deps, social, media } = setup();
    const id = await social.addPost(post({ kind: "video", media: [{ path: `social/${DRAFT}/0.mp4`, kind: "video" }], coverPath: `social/${DRAFT}/1.jpg` }));
    expect(await socialAction({ pin: PIN, action: "remove", id }, IP, PIN, deps)).toEqual({ ok: true });
    expect(social.posts.has(id)).toBe(false);
    expect(media.removed).toEqual([`social/${DRAFT}/0.mp4`, `social/${DRAFT}/1.jpg`]);

    const busy = await social.addPost(post({ status: "publishing", leaseUntil: NOW }));
    await expect(socialAction({ pin: PIN, action: "remove", id: busy }, IP, PIN, deps)).rejects.toMatchObject({ code: "failed-precondition" });
  });

  it("connects an account after Meta accepts the token", async () => {
    const { deps, social } = setup();
    social.accounts = {};
    await expect(socialAction({ pin: PIN, action: "connect", platform: "threads", token: "bad-token-0123456789abcdef" }, IP, PIN, deps)).rejects.toMatchObject({ code: "failed-precondition" });
    const r = await socialAction({ pin: PIN, action: "connect", platform: "threads", token: " THAAgood-token-0123456789 " }, IP, PIN, deps);
    expect(r).toEqual({ ok: true, accounts: { threads: { username: "dc_threads" } } });
    expect(social.accounts.threads).toMatchObject({ token: "THAAgood-token-0123456789", userId: "threads-id", refreshedAt: NOW });

    await socialAction({ pin: PIN, action: "disconnect", platform: "threads" }, IP, PIN, deps);
    expect(social.accounts.threads).toBeUndefined();
  });
});

describe("Instagram token kinds", async () => {
  const { accountApi, instagramApi } = await import("../src/social/meta.js");
  const fake = (body: unknown) => {
    const urls: string[] = [];
    const f = async (url: string) => {
      urls.push(url);
      return { ok: true, status: 200, json: async () => body };
    };
    return { f, urls };
  };

  it("takes the Instagram account a Unified-login token was issued for", async () => {
    const { f, urls } = fake({ id: "1784", username: "donuts_club_krop" });
    expect(await accountApi("instagram", f).me("EAAtoken-0123456789")).toEqual({ userId: "1784", username: "donuts_club_krop", host: "facebook" });
    expect(urls).toHaveLength(1);
  });

  it("falls back to graph.instagram.com for an EAA token Facebook rejects", async () => {
    const urls: string[] = [];
    const f = async (url: string) => {
      urls.push(url);
      const ig = url.startsWith("https://graph.instagram.com");
      return { ok: ig, status: ig ? 200 : 400, json: async () => (ig ? { user_id: "1784", username: "donuts_club_krop" } : { error: { message: "Object does not exist" } }) };
    };
    expect(await accountApi("instagram", f).me("EAAtoken-0123456789", "1784")).toEqual({ userId: "1784", username: "donuts_club_krop", host: "instagram" });
    expect(urls.at(-1)).toMatch(/^https:\/\/graph\.instagram\.com\/v24\.0\/me\?/);
    const pub = fake({ id: "c1" });
    await instagramApi("1784", "EAAtoken-0123456789", pub.f, "instagram").single("image", { path: "p", kind: "image", url: "https://x/y.jpg" }, "Hi");
    expect(pub.urls[0]).toBe("https://graph.instagram.com/v24.0/1784/media");
  });

  it("finds the Instagram account behind a Facebook token and publishes through graph.facebook.com", async () => {
    const { f, urls } = fake({ id: "fb-user", data: [{ id: "page1" }, { id: "page2", instagram_business_account: { id: "1784", username: "donuts_club_krop" } }] });
    expect(await accountApi("instagram", f).me("EAAtoken-0123456789")).toEqual({ userId: "1784", username: "donuts_club_krop", host: "facebook" });
    expect(urls[1]).toMatch(/^https:\/\/graph\.facebook\.com\/v24\.0\/me\/accounts\?/);
    expect(await accountApi("instagram", f).refresh("EAAtoken-0123456789")).toEqual({ token: "EAAtoken-0123456789" });

    const pub = fake({ id: "c1" });
    await instagramApi("1784", "EAAtoken-0123456789", pub.f).single("image", { path: "p", kind: "image", url: "https://x/y.jpg" }, "Hi");
    expect(pub.urls[0]).toBe("https://graph.facebook.com/v24.0/1784/media");
  });

  it("sends the Reels cover as cover_url or thumb_offset", async () => {
    const bodies: URLSearchParams[] = [];
    const f = async (_url: string, init?: { body?: URLSearchParams }) => {
      if (init?.body) bodies.push(init.body);
      return { ok: true, status: 200, json: async () => ({ id: "c1" }) };
    };
    const ig = instagramApi("1784", "IGtoken-0123456789", f, "instagram");
    const video = { path: "p", kind: "video" as const, url: "https://x/v.mp4" };
    await ig.single("video", video, "Hi", { url: "https://x/c.jpg" });
    await ig.single("video", video, "Hi", { offsetMs: 0 });
    await ig.single("video", video, "Hi");
    expect(bodies.map((b) => [b.get("media_type"), b.get("cover_url"), b.get("thumb_offset")])).toEqual([
      ["REELS", "https://x/c.jpg", null],
      ["REELS", null, "0"],
      ["REELS", null, null],
    ]);
  });

  it("keeps Instagram Login tokens on graph.instagram.com", async () => {
    const { f, urls } = fake({ user_id: "1784", username: "donuts_club_krop" });
    expect(await accountApi("instagram", f).me("IGAAtoken-0123456789")).toMatchObject({ userId: "1784", host: "instagram" });
    expect(urls[0]).toMatch(/^https:\/\/graph\.instagram\.com\/v24\.0\/me\?/);
  });

  it("checks a Facebook token against the account id given from the dashboard", async () => {
    const { f, urls } = fake({ id: "17841446914255549", username: "donuts_club_krop" });
    expect(await accountApi("instagram", f).me("EAAtoken-0123456789", "17841446914255549")).toEqual({ userId: "17841446914255549", username: "donuts_club_krop", host: "facebook" });
    expect(urls[0]).toMatch(/^https:\/\/graph\.facebook\.com\/v24\.0\/17841446914255549\?fields=id%2Cusername/);
  });

  it("explains a Facebook token without an Instagram account", async () => {
    const { f } = fake({ data: [{ id: "page1" }] });
    await expect(accountApi("instagram", f).me("EAAtoken-0123456789")).rejects.toThrow();
  });
});

describe("planner drafts and approval", () => {
  const HOUR = 60 * MIN;
  const synced: { id: string; status: string }[] = [];
  const notifier = { sync: async (id: string, p: SocialPost) => void synced.push({ id, status: p.status }), ensureWebhook: async () => {} };

  async function withPlanner() {
    const env = setup();
    env.deps.approval = notifier;
    synced.length = 0;
    const add = async (name: string, role: string) => ((await socialAction({ pin: PIN, action: "addMember", name, role, v: 2 }, IP, PIN, env.deps)) as { pin: string }).pin;
    const planner = await add("Планувальник", "planner");
    const editor = await add("Настя", "editor");
    for (const f of ["0.mp4", "1.mp4", "2.mp4", "3.mp4"]) env.media.files.add(`social/${DRAFT}/${f}`);
    const propose = (over: Record<string, unknown> = {}, n = 0, at = NOW.getTime() + 6 * HOUR) =>
      socialAction(
        {
          pin: planner,
          action: "propose",
          draftId: DRAFT,
          reason: "Новинка росте у продажах — показуємо новим людям.",
          sourceRef: `tg:${100 + n}`,
          post: { kind: "video", platforms: ["instagram", "threads"], caption: "Мандаринка вже тут 🍊", media: [{ path: `social/${DRAFT}/${n}.mp4`, kind: "video" }], thumb: THUMB, scheduledAt: new Date(at).toISOString(), ...over },
        },
        IP,
        PIN,
        env.deps,
      ) as Promise<{ id: string }>;
    return { ...env, planner, editor, propose };
  }

  it("lets the planner only propose drafts, never publish", async () => {
    const { deps, planner, propose, social } = await withPlanner();
    const { id } = await propose();
    expect(social.posts.get(id)).toMatchObject({ status: "pending_approval", source: "planner", sourceRef: "tg:100", createdBy: "Планувальник" });
    expect(synced).toEqual([{ id, status: "pending_approval" }]);
    for (const action of ["create", "update", "now", "remove", "approve", "posts", "team"]) {
      await expect(socialAction({ pin: planner, action, id }, IP, PIN, deps)).rejects.toMatchObject({ code: "permission-denied" });
    }
    const recent = (await socialAction({ pin: planner, action: "recent" }, IP, PIN, deps)) as { items: { sourceRef?: string; status: string }[] };
    expect(recent.items).toMatchObject([{ sourceRef: "tg:100", status: "pending_approval" }]);
  });

  it("checks what the planner proposes", async () => {
    const { propose } = await withPlanner();
    await expect(propose({}, 0, NOW.getTime() + 13 * HOUR)).rejects.toMatchObject({ message: "Публікуємо лише з 08:00 до 22:00 за Києвом." });
    await expect(propose({}, 0, NOW.getTime() + MIN)).rejects.toMatchObject({ code: "invalid-argument" });
    await expect(propose({ media: [{ path: "social/ffffffffffffffff/0.mp4", kind: "video" }] })).rejects.toMatchObject({ code: "invalid-argument" });
  });

  it("never publishes a draft nobody approved and lets it expire", async () => {
    const { propose, social, meta, tick, advance } = await withPlanner();
    const { id } = await propose({}, 0, NOW.getTime() + 2 * HOUR);
    await tick();
    advance(3 * HOUR);
    await tick();
    expect(meta.instagram.calls).toEqual([]);
    expect(meta.threads.calls).toEqual([]);
    expect(social.posts.get(id)!.status).toBe("expired");
    expect(synced.at(-1)).toEqual({ id, status: "expired" });
  });

  it("publishes only after the owner approves", async () => {
    const { deps, editor, propose, social, meta, tick, advance } = await withPlanner();
    const { id } = await propose({}, 0, NOW.getTime() + 2 * HOUR);
    await expect(socialAction({ pin: editor, action: "approve", id }, IP, PIN, deps)).rejects.toMatchObject({ code: "permission-denied" });
    await expect(socialAction({ pin: editor, action: "now", id }, IP, PIN, deps)).rejects.toMatchObject({ message: "Спершу схваліть чернетку." });
    const r = (await socialAction({ pin: PIN, action: "approve", id }, IP, PIN, deps)) as { status: string; approvedBy: string };
    expect(r).toMatchObject({ status: "scheduled", approvedBy: "Власник" });
    advance(2 * HOUR);
    await tick();
    expect(social.posts.get(id)!.status).toBe("published");
    expect(meta.instagram.calls.length).toBeGreaterThan(0);
  });

  it("keeps a rescheduled draft waiting and refuses to approve a missed one", async () => {
    const { deps, editor, propose, social, advance } = await withPlanner();
    const { id } = await propose({}, 0, NOW.getTime() + 2 * HOUR);
    await socialAction({ pin: editor, action: "update", id, caption: "Новий текст", scheduledAt: new Date(NOW.getTime() + 4 * HOUR).toISOString() }, IP, PIN, deps);
    expect(social.posts.get(id)).toMatchObject({ status: "pending_approval", caption: "Новий текст" });
    await expect(socialAction({ pin: editor, action: "update", id, scheduledAt: new Date(NOW.getTime() + 14 * HOUR).toISOString() }, IP, PIN, deps)).rejects.toMatchObject({ code: "failed-precondition" });
    advance(5 * HOUR);
    await expect(socialAction({ pin: PIN, action: "approve", id }, IP, PIN, deps)).rejects.toMatchObject({ message: "Час публікації минув — оберіть інший." });
  });

  it("holds approved planner posts to daily limits and gaps", async () => {
    const { deps, propose } = await withPlanner();
    const a = await propose({}, 0, NOW.getTime() + 2 * HOUR);
    const b = await propose({}, 1, NOW.getTime() + 5 * HOUR);
    const story = { kind: "story", platforms: ["instagram"], caption: "" };
    const c = await propose(story, 2, NOW.getTime() + 2 * HOUR + 10 * MIN);
    const d = await propose(story, 3, NOW.getTime() + 3 * HOUR);
    await socialAction({ pin: PIN, action: "approve", id: a.id }, IP, PIN, deps);
    await expect(socialAction({ pin: PIN, action: "approve", id: b.id }, IP, PIN, deps)).rejects.toMatchObject({ message: "У цей день уже є Reels — оберіть інший день." });
    await expect(socialAction({ pin: PIN, action: "approve", id: c.id }, IP, PIN, deps)).rejects.toMatchObject({ message: "Між публікаціями має бути щонайменше 30 хвилин." });
    await expect(socialAction({ pin: PIN, action: "approve", id: d.id }, IP, PIN, deps)).rejects.toMatchObject({ message: "На цей день уже є публікація, а ліміт — одна на день. Оберіть інший день." });
  });

  it("rejects a draft and frees its media", async () => {
    const { deps, propose, social, media } = await withPlanner();
    const { id } = await propose();
    expect(await socialAction({ pin: PIN, action: "reject", id }, IP, PIN, deps)).toMatchObject({ status: "rejected" });
    expect(media.removed).toEqual([`social/${DRAFT}/0.mp4`]);
    await expect(socialAction({ pin: PIN, action: "approve", id }, IP, PIN, deps)).rejects.toMatchObject({ message: "Чернетку відхилено." });
    expect(social.posts.get(id)!.status).toBe("rejected");
  });

  it("hides drafts and the planner from app builds that do not know them", async () => {
    const { deps, propose } = await withPlanner();
    await propose();
    const old = (await socialAction({ pin: PIN, action: "posts" }, IP, PIN, deps)) as { items: unknown[] };
    const fresh = (await socialAction({ pin: PIN, action: "posts", v: 2 }, IP, PIN, deps)) as { items: { status: string; reason?: string }[] };
    expect(old.items).toEqual([]);
    expect(fresh.items).toMatchObject([{ status: "pending_approval", reason: "Новинка росте у продажах — показуємо новим людям." }]);
    const team = (v: number) => socialAction({ pin: PIN, action: "team", v }, IP, PIN, deps) as Promise<{ members: { role: string }[] }>;
    expect((await team(1)).members.map((m) => m.role)).toEqual(["editor"]);
    expect((await team(2)).members.map((m) => m.role)).toEqual(["planner", "editor"]);
  });
});

describe("Kyiv time", () => {
  it("reads and prints times in Kyiv", () => {
    const now = new Date("2026-11-27T10:00:00Z");
    expect(parseKyivTime("18:30", now)?.toISOString()).toBe("2026-11-27T16:30:00.000Z");
    expect(parseKyivTime("9:05", now)?.toISOString()).toBe("2026-11-28T07:05:00.000Z");
    expect(parseKyivTime("01.12 08:00", now)?.toISOString()).toBe("2026-12-01T06:00:00.000Z");
    expect(parseKyivTime("15.07 12:00", now)?.toISOString()).toBe("2027-07-15T09:00:00.000Z");
    expect(parseKyivTime("25:00", now)).toBeNull();
    expect(parseKyivTime("завтра", now)).toBeNull();
    expect(kyivLabel(new Date("2026-11-28T16:30:00Z"))).toBe("сб 28.11 о 18:30");
    expect(kyivLabel(new Date("2026-07-15T09:00:00Z"))).toBe("ср 15.07 о 12:00");
  });
});

describe("approval bot", () => {
  const cfg = { token: "123:abc", ownerChat: "555", webhookUrl: "https://hook" };

  function bot() {
    const env = setup();
    const calls: { method: string; body: Record<string, unknown> }[] = [];
    const f = (async (url: string, init: RequestInit) => {
      const method = url.split("/").pop()!;
      const body = init.body instanceof FormData ? Object.fromEntries([...init.body.entries()].map(([k, v]) => [k, typeof v === "string" ? v : "<file>"])) : JSON.parse(String(init.body));
      calls.push({ method, body });
      const result = method === "getWebhookInfo" ? { url: "" } : { message_id: 42 };
      return new Response(JSON.stringify({ ok: true, result }));
    }) as typeof fetch;
    const tg = new TelegramApproval(cfg, env.deps, f);
    env.deps.approval = tg;
    return { ...env, tg, calls };
  }

  const draft = (over: Partial<SocialPost> = {}): SocialPost => ({
    kind: "video",
    platforms: ["instagram", "threads"],
    caption: "Мандаринка вже тут 🍊",
    media: [{ path: `social/${DRAFT}/0.mp4`, kind: "video" }],
    thumb: THUMB,
    scheduledAt: new Date(NOW.getTime() + 3 * 60 * MIN),
    status: "pending_approval",
    results: {},
    createdAt: NOW,
    updatedAt: NOW,
    source: "planner",
    sourceRef: "tg:1",
    reason: "Новинка росте у продажах.",
    ...over,
  });

  it("sends a card with buttons, sets the webhook and remembers the message", async () => {
    const { tg, social, calls } = bot();
    const id = await social.addPost(draft());
    await tg.sync(id, social.posts.get(id)!);
    expect(calls.map((c) => c.method)).toEqual(["getWebhookInfo", "setWebhook", "sendPhoto"]);
    expect(calls[1].body).toMatchObject({ url: "https://hook", secret_token: webhookSecret("123:abc") });
    expect(calls[2].body.caption).toContain("🎬 Reels → Instagram, Threads");
    expect(calls[2].body.caption).toContain("💡 Новинка росте у продажах.");
    expect(JSON.parse(String(calls[2].body.reply_markup)).inline_keyboard[0]).toEqual([
      { text: "✅ Схвалити", callback_data: `a:${id}` },
      { text: "❌ Відхилити", callback_data: `r:${id}` },
    ]);
    expect(social.posts.get(id)!.approval).toEqual({ chatId: "555", messageId: 42, photo: true });
  });

  it("approves from the owner's chat only and updates the card", async () => {
    const { tg, deps, social, calls } = bot();
    const id = await social.addPost(draft({ approval: { chatId: "555", messageId: 42, photo: true } }));
    await handleApprovalUpdate({ callback_query: { id: "q1", data: `a:${id}`, message: { chat: { id: 999 } } } }, tg, cfg, deps);
    expect(social.posts.get(id)!.status).toBe("pending_approval");
    expect(calls.at(-1)).toMatchObject({ method: "answerCallbackQuery", body: { text: "Немає доступу." } });
    await handleApprovalUpdate({ callback_query: { id: "q2", data: `a:${id}`, message: { chat: { id: 555 } } } }, tg, cfg, deps);
    expect(social.posts.get(id)).toMatchObject({ status: "scheduled", approvedBy: "Власник (Telegram)" });
    const edit = calls.find((c) => c.method === "editMessageCaption")!;
    expect(edit.body.caption).toContain("✅ Схвалено — Власник (Telegram)");
    expect(edit.body.reply_markup).toEqual({ inline_keyboard: [] });
  });

  it("changes the text and the time through replies", async () => {
    const { tg, deps, social, calls } = bot();
    const id = await social.addPost(draft());
    const owner = { chat: { id: 555 } };
    await handleApprovalUpdate({ callback_query: { id: "q", data: `e:${id}`, message: owner } }, tg, cfg, deps);
    await handleApprovalUpdate({ message: { ...owner, text: "Інший текст 🍩" } }, tg, cfg, deps);
    expect(social.posts.get(id)!.caption).toBe("Інший текст 🍩");
    await handleApprovalUpdate({ callback_query: { id: "q", data: `t:${id}`, message: owner } }, tg, cfg, deps);
    await handleApprovalUpdate({ message: { ...owner, text: "колись" } }, tg, cfg, deps);
    expect(calls.at(-1)!.body.text).toContain("Не зрозумів час");
    await handleApprovalUpdate({ message: { ...owner, text: "02.11 18:30" } }, tg, cfg, deps);
    expect(social.posts.get(id)!.scheduledAt.toISOString()).toBe("2026-11-02T16:30:00.000Z");
    expect(social.botState).toBeNull();
    await handleApprovalUpdate({ message: { chat: { id: 1 }, text: "/start" } }, tg, cfg, deps);
    expect(calls.at(-1)!.body.text).not.toContain("Привіт");
  });

  it("reports why an approval failed", async () => {
    const { tg, deps, social, calls } = bot();
    const id = await social.addPost(draft({ status: "expired" }));
    await handleApprovalUpdate({ callback_query: { id: "q", data: `a:${id}`, message: { chat: { id: 555 } } } }, tg, cfg, deps);
    expect(calls.at(-1)).toMatchObject({ method: "answerCallbackQuery", body: { text: "Час публікації минув — оберіть інший.", show_alert: true } });
  });
});

describe("sales summary", () => {
  it("compares the last week with the four-week average and finds new items, peaks and Glovo", async () => {
    const now = new Date("2026-11-27T08:00:00Z");
    const at = (daysAgo: number, hour: number) => String(new Date(now.getTime() - daysAgo * 24 * 3600_000).setUTCHours(hour - 2, 10, 0, 0));
    const src = {
      async request<T>(method: string, q: Record<string, string | number> = {}): Promise<T> {
        if (method === "menu.getCategories") return [{ category_id: "7", category_name: "Пончики" }] as T;
        if (method === "dash.getProductsSales") {
          const span = String(q.dateFrom) + String(q.dateTo);
          if (span === "2026100220261029") return [{ product_id: "1", product_name: "Класичний", category_id: "7", count: "40" }] as T;
          if (span === "2026103020261126") return [
            { product_id: "1", product_name: "Класичний", category_id: "7", count: "40", payed_sum: "400000" },
            { product_id: "2", product_name: "Мандаринка", category_id: "7", count: "30", payed_sum: "270000" },
          ] as T;
          if (span === "2026112020261126") return [
            { product_id: "1", product_name: "Класичний", category_id: "7", count: "4", payed_sum: "40000" },
            { product_id: "2", product_name: "Мандаринка", category_id: "7", count: "20", payed_sum: "180000" },
          ] as T;
          return [{ product_id: "2", product_name: "Мандаринка", category_id: "7", count: "5" }] as T;
        }
        if (method === "dash.getTransactions") {
          if (q.dateFrom !== "20261120") return [] as T;
          return [
            { transaction_id: "1", date_close: at(2, 9), payed_sum: "10000", payed_bonus: "0" },
            { transaction_id: "2", date_close: at(2, 9), payed_sum: "20000", payed_bonus: "1000" },
            { transaction_id: "3", date_close: at(3, 18), payed_sum: "30000", payed_third_party: "30000" },
            { transaction_id: "4", date_close: at(3, 18), payed_sum: "99900", print_fiscal: "2" },
          ] as T;
        }
        throw new Error(method);
      },
    };
    const s = await salesSummary(src, now);
    expect(s.products.map((p) => [p.name, p.week, p.weeklyAvg4, p.trend, p.isNew])).toEqual([
      ["Мандаринка", 20, 7.5, 1.67, true],
      ["Класичний", 4, 10, -0.6, false],
    ]);
    expect(s.falling).toEqual(["Класичний"]);
    expect(s.newItems).toEqual(["Мандаринка"]);
    expect(s.categories).toEqual([{ name: "Пончики", week: 24, weeklyAvg4: 17.5 }]);
    expect(s.peakHours).toEqual([9, 18]);
    expect(s.checks).toEqual({ week: 3, fourWeeks: 3 });
    expect(s.averageCheck.week).toBe(203);
    expect(s.glovo.week).toBe(1);
  });
});
