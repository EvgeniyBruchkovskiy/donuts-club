import { existsSync } from "node:fs";
import { copyFile, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { loadConfig, need, ROOT, type Config } from "./config.js";
import { Library, type Video } from "./library.js";
import { encodeForMeta, sha256, thumbBase64 } from "./media.js";
import { checkPlan, extractJson, kyivText, runBrain, type Checked } from "./plan.js";
import { SocialApi, type RecentPost } from "./social.js";
import { addVideo, BotApi, ingestOnce } from "./telegram.js";

const log = (m: string) => console.log(`[${new Date().toISOString()}] ${m}`);
const library = (cfg: Config) => new Library(join(cfg.dataDir, "library.json"));
const stamp = () => new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const safe = (id: string) => id.replace(/[^A-Za-z0-9_-]/g, "_");

function syncStatuses(lib: Library, recent: RecentPost[]): void {
  for (const v of lib.all().filter((x) => x.status === "planned" && x.postId)) {
    const post = recent.find((r) => r.id === v.postId);
    if (!post) continue;
    if (post.status === "published") lib.update(v.id, { status: "used" });
    else if (post.status === "rejected") lib.update(v.id, { status: "rejected" });
    else if (post.status === "expired") lib.update(v.id, { status: "new", postId: undefined, plannedAt: undefined });
  }
  lib.save();
}

function videoInput(v: Video) {
  return {
    id: v.id,
    caption: v.caption,
    date: v.date,
    duration: v.duration,
    orientation: v.orientation,
    hasAudio: v.hasAudio,
    sizeMb: Math.round(v.size / 1048576),
    sheet: `sheets/${safe(v.id)}.jpg`,
  };
}

function report(checked: Checked, proposed: string[], dry: boolean): string {
  const lines = [dry ? "# Сухий прогін — нічого не надіслано" : "# План надіслано на схвалення", ""];
  if (checked.posts.length) {
    lines.push("## Публікації");
    for (const p of checked.posts) {
      lines.push(`- ${kyivText(p.at)} · ${p.type === "reel" ? "Reels" : "Сторіс"} · ${p.platforms.join("+")} · ${p.media_id}`);
      if (p.caption) lines.push(`  Текст: ${p.caption.replace(/\n/g, " ⏎ ")}`);
      if (p.overlay_text) lines.push(`  На відео: ${p.overlay_text}`);
      lines.push(`  Чому: ${p.reason}`);
    }
  } else lines.push("Підходящого матеріалу немає — нічого не пропоную.");
  if (checked.dropped.length) {
    lines.push("", "## Відкинуто перевіркою");
    for (const d of checked.dropped) lines.push(`- ${d.why}`);
  }
  if (checked.needToShoot.length) {
    lines.push("", "## Що доснятиме Іра");
    for (const n of checked.needToShoot) lines.push(`- ${n}`);
  }
  if (checked.notes) lines.push("", "## Нотатки", checked.notes);
  if (proposed.length) lines.push("", `Чернетки: ${proposed.join(", ")}`);
  return lines.join("\n");
}

async function plan(cfg: Config, dry: boolean): Promise<void> {
  need(cfg, ["plannerPin", "plannerCmd"]);
  const lib = library(cfg);
  const api = new SocialApi(cfg.socialUrl, cfg.plannerPin);
  const recent = await api.recent();
  syncStatuses(lib, recent);
  const sales = await api.sales().catch((e) => ({ error: `Poster недоступний: ${e instanceof Error ? e.message : String(e)}` }));
  const videos = lib.all().filter((v) => v.status === "new").slice(-40);

  const runDir = join(cfg.dataDir, "runs", stamp());
  await mkdir(join(runDir, "sheets"), { recursive: true });
  for (const v of videos) if (existsSync(v.sheet)) await copyFile(v.sheet, join(runDir, "sheets", `${safe(v.id)}.jpg`));
  const now = new Date();
  const input = {
    now: now.toISOString(),
    timezone: "Europe/Kyiv",
    limits: { reelsPerDay: cfg.reelsPerDay, storiesPerDay: cfg.storiesPerDay, postsPerDay: cfg.postsPerDay, repeatDays: cfg.repeatDays, window: "08:00–22:00", minGapMinutes: 30 },
    videos: videos.map(videoInput),
    sales,
    recent: recent.slice(0, 40).map((r) => ({ kind: r.kind, caption: r.caption, scheduledAt: r.scheduledAt, status: r.status, sourceRef: r.sourceRef })),
  };
  await writeFile(join(runDir, "input.json"), JSON.stringify(input, null, 2));
  const instructions = await readFile(join(ROOT, "instructions.md"), "utf8");
  const prompt = `${instructions}\n\nПапка запуску: ${runDir}\nПрочитай ${join(runDir, "input.json")} і переглянь кожен файл у ${join(runDir, "sheets")}. Відповідай лише JSON.`;
  log(`планування: ${videos.length} нових відео, ${recent.length} останніх публікацій`);

  const answer = await runBrain(cfg.plannerCmd, prompt, runDir, cfg.brainTimeoutMs);
  await writeFile(join(runDir, "answer.txt"), answer);
  const checked = checkPlan(extractJson(answer), { now, videos, recent, repeatDays: cfg.repeatDays, reelsPerDay: cfg.reelsPerDay, storiesPerDay: cfg.storiesPerDay, postsPerDay: cfg.postsPerDay });

  const proposed: string[] = [];
  if (!dry) {
    for (const p of checked.posts) {
      const v = lib.get(p.media_id)!;
      try {
        const out = join(runDir, `${safe(v.id)}.${p.type}.mp4`);
        await encodeForMeta(v.file, out, p.type, p.overlay_text, cfg.captionScript);
        const thumb = await thumbBase64(out, Math.min(1, v.duration / 3), join(runDir, `${safe(v.id)}.thumb.jpg`));
        const up = await api.upload();
        await api.put(up.files[0].url, out, up.files[0].contentType);
        const { id } = await api.propose(
          up.draftId,
          { kind: p.type === "reel" ? "video" : "story", platforms: p.platforms, caption: p.caption, media: [{ path: up.files[0].path, kind: "video" }], thumb, scheduledAt: p.at.toISOString() },
          p.reason,
          v.id,
        );
        lib.update(v.id, { status: "planned", postId: id, plannedAt: new Date().toISOString() });
        lib.save();
        proposed.push(id);
        log(`чернетка ${id}: ${p.type} ${kyivText(p.at)} з ${v.id}`);
      } catch (e) {
        checked.dropped.push({ post: p, why: `не вдалося надіслати ${v.id}: ${e instanceof Error ? e.message : String(e)}` });
      }
    }
  }
  const text = report(checked, proposed, dry);
  await writeFile(join(runDir, "report.md"), text);
  console.log(text);
}

async function ingest(cfg: Config, once: boolean): Promise<void> {
  need(cfg, ["tgToken"]);
  const lib = library(cfg);
  const api = new BotApi(cfg.tgApiUrl, cfg.tgToken);
  if (!cfg.tgChannelId) log("TG_CHANNEL_ID не задано — опублікуйте щось у каналі, і я покажу його ID");
  for (;;) {
    try {
      const n = await ingestOnce(lib, cfg, api, once ? 0 : 50, log);
      if (n) log(`додано відео: ${n}`);
      if (once) return;
    } catch (e) {
      log(`помилка: ${e instanceof Error ? e.message : String(e)}`);
      if (once) throw e;
      await new Promise((r) => setTimeout(r, 15_000));
    }
  }
}

async function importDir(cfg: Config, dir: string): Promise<void> {
  const lib = library(cfg);
  for (const name of (await readdir(dir)).sort()) {
    if (!/\.(mp4|mov|m4v)$/i.test(name)) continue;
    const file = join(dir, name);
    const side = join(dir, `${basename(name, extname(name))}.txt`);
    const caption = existsSync(side) ? await readFile(side, "utf8") : "";
    const id = `file:${(await sha256(file)).slice(0, 16)}`;
    await addVideo(lib, cfg, id, file, caption, (await stat(file)).mtime, {}, log);
  }
}

function status(cfg: Config): void {
  const all = library(cfg).all();
  const by = (s: string) => all.filter((v) => v.status === s).length;
  console.log(`Відео: ${all.length} · нові ${by("new")} · заплановані ${by("planned")} · використані ${by("used")} · відхилені ${by("rejected")}`);
  for (const v of all.slice(-10)) console.log(`  ${v.status.padEnd(8)} ${v.id} ${v.duration} с ${v.orientation} ${v.caption.slice(0, 60).replace(/\n/g, " ")}`);
}

async function main(): Promise<void> {
  const [cmd, ...args] = process.argv.slice(2);
  const cfg = loadConfig();
  switch (cmd) {
    case "plan":
      return plan(cfg, args.includes("--dry-run"));
    case "ingest":
      return ingest(cfg, args.includes("--once"));
    case "import":
      if (!args[0]) throw new Error("вкажіть папку з відео");
      return importDir(cfg, args[0]);
    case "status":
      return status(cfg);
    case "whoami": {
      need(cfg, ["plannerPin"]);
      const r = await new SocialApi(cfg.socialUrl, cfg.plannerPin).login();
      console.log(r.me);
      return;
    }
    default:
      console.log("Команди: ingest [--once] · import <папка> · plan [--dry-run] · status · whoami");
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});
