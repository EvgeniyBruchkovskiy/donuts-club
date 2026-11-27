import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { loadConfig, parseEnv, type Config } from "../src/config.js";
import { Library, orientationOf, type Video } from "../src/library.js";
import { encodeArgs, encodeForMeta, parseProbe, probe, thumbBase64 } from "../src/media.js";
import { checkPlan, extractJson, type PlanContext } from "../src/plan.js";
import type { RecentPost } from "../src/social.js";
import { BotApi, channelPosts, ingestOnce, videoOf, type TgUpdate } from "../src/telegram.js";

const NOW = new Date("2026-11-27T07:00:00Z");
const H = 3600_000;

function video(id: string, over: Partial<Video> = {}): Video {
  return { id, date: NOW.toISOString(), caption: "Глазуруємо мандаринку", file: `/m/${id}.mp4`, sha256: id, size: 5e6, duration: 15, width: 1080, height: 1920, orientation: "9:16", hasAudio: true, sheet: `/m/${id}.jpg`, status: "new", ...over };
}

const reel = (over: Record<string, unknown> = {}) => ({
  type: "reel",
  platforms: ["instagram", "threads"],
  media_id: "tg:1:1",
  caption: "Мандаринка вже тут 🍊 #donutsclub #кропивницький",
  scheduled_at: new Date(NOW.getTime() + 9 * H).toISOString(),
  reason: "Мандаринка росте на 60% до середнього — показуємо новим людям.",
  ...over,
});

const story = (n: number, hoursAhead: number, over: Record<string, unknown> = {}) => ({
  type: "story",
  platforms: ["instagram"],
  media_id: `tg:1:${n}`,
  caption: "",
  overlay_text: "Свіжі пончики вже тут",
  scheduled_at: new Date(NOW.getTime() + hoursAhead * H).toISOString(),
  reason: "Ранкові сторіс для підписників про свіжу випічку.",
  ...over,
});

function ctx(over: Partial<PlanContext> = {}): PlanContext {
  return { now: NOW, videos: [1, 2, 3, 4, 5, 6].map((n) => video(`tg:1:${n}`)), recent: [], repeatDays: 14, reelsPerDay: 1, storiesPerDay: 3, postsPerDay: 6, ...over };
}

describe("config", () => {
  it("reads .env lines and falls back to safe defaults", () => {
    expect(parseEnv("# коментар\nPLANNER_PIN=123456\nPLANNER_CMD=\"run -p\"\nBAD LINE\n")).toEqual({ PLANNER_PIN: "123456", PLANNER_CMD: "run -p" });
    const cfg = loadConfig({ REELS_PER_DAY: "5", STORIES_PER_DAY: "2", TG_API_URL: "http://127.0.0.1:8081/" }, "/nope/.env");
    expect(cfg).toMatchObject({ reelsPerDay: 1, storiesPerDay: 2, tgApiUrl: "http://127.0.0.1:8081", repeatDays: 14 });
  });
});

describe("plan check", () => {
  it("finds the JSON in a reply", () => {
    expect(extractJson('Ось план:\n```json\n{"posts":[],"notes":"ok"}\n```')).toEqual({ posts: [], notes: "ok" });
    expect(() => extractJson("нічого")).toThrow();
  });

  it("accepts a good plan and keeps stories Instagram-only", () => {
    const r = checkPlan({ posts: [reel(), story(2, 3)], need_to_shoot: ["Синнамон крупно, 10 с"], notes: "ок" }, ctx());
    expect(r.dropped).toEqual([]);
    expect(r.posts.map((p) => [p.type, p.media_id, p.platforms])).toEqual([
      ["story", "tg:1:2", ["instagram"]],
      ["reel", "tg:1:1", ["instagram", "threads"]],
    ]);
    expect(r.posts[0].caption).toBe("");
    expect(r.needToShoot).toEqual(["Синнамон крупно, 10 с"]);
  });

  it("drops what breaks the rules instead of sending it", () => {
    const night = new Date("2026-11-27T21:30:00Z").toISOString();
    const c = ctx({
      videos: [
        video("tg:1:1"),
        video("tg:1:2", { orientation: "16:9", width: 1920, height: 1080 }),
        video("tg:1:3", { caption: "Майстер-клас для дітей" }),
        video("tg:1:4", { caption: "Майстер-клас для дітей #згода" }),
        video("tg:1:5", { status: "planned" }),
        video("tg:1:6", { duration: 120 }),
      ],
    });
    const r = checkPlan(
      {
        posts: [
          reel({ media_id: "tg:1:2" }),
          reel({ media_id: "tg:1:3" }),
          reel({ media_id: "tg:1:5" }),
          reel({ media_id: "tg:1:6" }),
          reel({ media_id: "tg:9:9" }),
          reel({ scheduled_at: night }),
          reel({ caption: "#a #b #c #d #e #f" }),
          story(1, 2, { platforms: ["instagram", "threads"] }),
          reel({ reason: "бо так" }),
          reel({ media_id: "tg:1:4" }),
        ],
      },
      c,
    );
    expect(r.dropped.map((d) => d.why)).toEqual([
      "для Reels потрібне вертикальне відео, а tg:1:2 — 16:9",
      "на відео tg:1:3 діти, а в підписі Іри немає #згода",
      "відео tg:1:5 вже використане",
      "Reels 7–60 с, а tg:1:6 — 120 с",
      "немає відео tg:9:9",
      "час лише з 08:00 до 22:00 за Києвом",
      "забагато хештегів (до 5)",
      "сторіс лише в Instagram",
      "reason 10–500 символів",
    ]);
    expect(r.posts.map((p) => p.media_id)).toEqual(["tg:1:4"]);
  });

  it("keeps daily limits, gaps and the repeat window including what is already queued", () => {
    const recent: RecentPost[] = [
      { id: "a", kind: "video", platforms: ["instagram"], caption: "", scheduledAt: new Date(NOW.getTime() + 5 * H).toISOString(), status: "scheduled" },
      { id: "b", kind: "story", platforms: ["instagram"], caption: "", scheduledAt: new Date(NOW.getTime() + 2 * H).toISOString(), status: "pending_approval", sourceRef: "tg:1:6" },
      { id: "c", kind: "video", platforms: ["instagram"], caption: "", scheduledAt: new Date(NOW.getTime() - 3 * 24 * H).toISOString(), status: "published", sourceRef: "tg:1:5" },
    ];
    const r = checkPlan({ posts: [reel(), story(2, 2.25), story(3, 3), story(4, 4), story(5, 6), story(6, 7)] }, ctx({ recent, storiesPerDay: 3 }));
    expect(r.dropped.map((d) => d.why)).toEqual([
      "ліміт Reels на цей день",
      "менше 30 хв до іншої публікації",
      "відео tg:1:5 вже було за 14 днів",
      "відео tg:1:6 вже було за 14 днів",
    ]);
    expect(r.posts.map((p) => p.media_id)).toEqual(["tg:1:3", "tg:1:4"]);
  });

  it("keeps to one publication a day on a careful start", () => {
    const r = checkPlan({ posts: [reel(), story(2, 2), story(3, 30)] }, ctx({ postsPerDay: 1 }));
    expect(r.dropped.map((d) => d.why)).toEqual(["ліміт публікацій на цей день"]);
    expect(r.posts.map((p) => p.media_id)).toEqual(["tg:1:1", "tg:1:3"]);
  });
});

const msg = (id: number, chat: number, extra: object) => ({ message_id: id, date: 1_795_000_000, chat: { id: chat, title: "Відео" }, ...extra });

describe("telegram", () => {
  it("takes videos and video files from our channel only", () => {
    const updates: TgUpdate[] = [
      { update_id: 1, channel_post: msg(1, -100, { video: { file_id: "v1" }, caption: "Глазур" }) },
      { update_id: 2, channel_post: msg(2, -100, { document: { file_id: "d1", mime_type: "video/quicktime", file_name: "IMG.MOV" } }) },
      { update_id: 3, channel_post: msg(3, -100, { text: "привіт" }) },
      { update_id: 4, channel_post: msg(4, -200, { video: { file_id: "v2" } }) },
    ];
    const ours = channelPosts(updates, "-100");
    expect(ours.map((m) => m.message_id)).toEqual([1, 2, 3]);
    expect(ours.map(videoOf)).toEqual([{ fileId: "v1", size: undefined }, { fileId: "d1", size: undefined }, null]);
  });
});

describe("media with ffmpeg", () => {
  const dir = mkdtempSync(join(tmpdir(), "planner-"));
  const src = join(dir, "src.mov");
  const cfg = { dataDir: join(dir, "data"), tgChannelId: "-100" } as Config;

  beforeAll(() => {
    execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "testsrc=size=720x1280:rate=50", "-f", "lavfi", "-i", "sine=frequency=440", "-t", "8", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", src]);
  }, 60_000);

  it("reads size, orientation and sound", async () => {
    const p = await probe(src);
    expect(p).toMatchObject({ width: 720, height: 1280, orientation: "9:16", hasAudio: true, fps: 50 });
    expect(p.duration).toBeCloseTo(8, 0);
    expect(orientationOf(1920, 1080)).toBe("16:9");
    expect(parseProbe(JSON.stringify({ streams: [{ codec_type: "video", width: 1920, height: 1080, side_data_list: [{ rotation: -90 }] }], format: { duration: "4.2" } }), 1)).toMatchObject({ width: 1080, height: 1920, orientation: "9:16", hasAudio: false });
  });

  it("re-encodes for Meta with text burned into a story and makes a small preview", async () => {
    const out = join(dir, "story.mp4");
    const p = await encodeForMeta(src, out, "story", "−30% на пончики після 19:00", join(import.meta.dirname, "..", "tools", "caption.swift"));
    expect(p).toMatchObject({ videoCodec: "h264", fps: 30, hasAudio: true, width: 720 });
    expect(encodeArgs("a", "b", "reel")).toContain("+faststart");
    const thumb = await thumbBase64(out, 1, join(dir, "t.jpg"));
    expect(thumb.startsWith("/9j/")).toBe(true);
    expect(thumb.length).toBeLessThan(110_000);
  }, 60_000);

  it("ingests a channel video once, even when it is posted again", async () => {
    const lib = new Library(join(dir, "data", "library.json"));
    const updates: TgUpdate[] = [
      { update_id: 10, channel_post: msg(5, -100, { video: { file_id: "f1" }, caption: "Мандаринка, вертикально" }) },
      { update_id: 11, channel_post: msg(6, -100, { video: { file_id: "f1" } }) },
    ];
    const api = { updates: async () => updates, fetchFile: async (_id: string, dest: string) => void execFileSync("cp", [src, dest]) } as unknown as BotApi;
    const added = await ingestOnce(lib, cfg, api, 0, () => {});
    expect(added).toBe(1);
    expect(lib.offset).toBe(12);
    const [v] = lib.all();
    expect(v).toMatchObject({ id: "tg:-100:5", caption: "Мандаринка, вертикально", orientation: "9:16", status: "new", chatId: "-100", messageId: 5 });
    expect(existsSync(v.sheet)).toBe(true);
    expect(new Library(join(dir, "data", "library.json")).all()).toHaveLength(1);
  }, 60_000);
});
