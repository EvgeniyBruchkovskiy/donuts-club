import { copyFile, mkdir, rm, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import type { Config } from "./config.js";
import type { Library } from "./library.js";
import { contactSheet, probe, sha256 } from "./media.js";

export interface TgMessage {
  message_id: number;
  date: number;
  chat: { id: number; title?: string; type?: string };
  caption?: string;
  text?: string;
  video?: { file_id: string; file_unique_id?: string; file_size?: number; mime_type?: string };
  document?: { file_id: string; file_unique_id?: string; file_size?: number; mime_type?: string; file_name?: string };
}

export interface TgUpdate {
  update_id: number;
  channel_post?: TgMessage;
  edited_channel_post?: TgMessage;
}

export interface VideoRef {
  fileId: string;
  size?: number;
}

export function videoOf(m: TgMessage): VideoRef | null {
  if (m.video) return { fileId: m.video.file_id, size: m.video.file_size };
  const d = m.document;
  if (d && (d.mime_type?.startsWith("video/") || /\.(mp4|mov|m4v)$/i.test(d.file_name ?? ""))) return { fileId: d.file_id, size: d.file_size };
  return null;
}

export const refOf = (m: TgMessage) => `tg:${m.chat.id}:${m.message_id}`;

export function channelPosts(updates: TgUpdate[], channelId: string): TgMessage[] {
  return updates.map((u) => u.channel_post).filter((m): m is TgMessage => Boolean(m && (!channelId || String(m.chat.id) === channelId)));
}

export class BotApi {
  constructor(
    private readonly base: string,
    private readonly token: string,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async call<T>(method: string, params: Record<string, unknown> = {}, timeoutMs = 70_000): Promise<T> {
    const res = await this.fetchFn(`${this.base}/bot${this.token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: T; description?: string };
    if (!json.ok) throw new Error(`telegram ${method}: ${json.description ?? res.status}`);
    return json.result as T;
  }

  updates(offset: number, timeoutSec: number): Promise<TgUpdate[]> {
    return this.call<TgUpdate[]>("getUpdates", { offset, timeout: timeoutSec, allowed_updates: ["channel_post"] }, (timeoutSec + 20) * 1000);
  }

  async fetchFile(fileId: string, dest: string): Promise<void> {
    const f = await this.call<{ file_path?: string }>("getFile", { file_id: fileId }, 600_000);
    if (!f.file_path) throw new Error("Telegram не віддав шлях до файлу");
    if (isAbsolute(f.file_path)) {
      await copyFile(f.file_path, dest);
      return;
    }
    const res = await this.fetchFn(`${this.base}/file/bot${this.token}/${f.file_path}`, { signal: AbortSignal.timeout(600_000) });
    if (!res.ok) throw new Error(`завантаження з Telegram: HTTP ${res.status}`);
    await writeFile(dest, Buffer.from(await res.arrayBuffer()));
  }
}

export interface IngestLog {
  (message: string): void;
}

export async function addVideo(lib: Library, cfg: Config, id: string, src: string, caption: string, date: Date, meta: { chatId?: string; messageId?: number }, log: IngestLog): Promise<boolean> {
  const hash = await sha256(src);
  if (lib.has(id, hash)) {
    log(`вже є: ${id}`);
    return false;
  }
  const dir = join(cfg.dataDir, "media");
  await mkdir(dir, { recursive: true });
  const safe = id.replace(/[^A-Za-z0-9_-]/g, "_");
  const file = join(dir, `${safe}.mp4`);
  if (src !== file) await copyFile(src, file);
  const p = await probe(file);
  const sheet = join(dir, `${safe}.sheet.jpg`);
  await contactSheet(file, sheet, p.duration);
  lib.add({
    id,
    ...meta,
    date: date.toISOString(),
    caption: caption.trim(),
    file,
    sha256: hash,
    size: p.size,
    duration: p.duration,
    width: p.width,
    height: p.height,
    orientation: p.orientation,
    hasAudio: p.hasAudio,
    sheet,
    status: "new",
  });
  lib.save();
  log(`нове відео ${id}: ${p.duration} с, ${p.orientation}, ${Math.round(p.size / 1048576)} МБ`);
  return true;
}

const attempts = new Map<string, number>();

export async function ingestOnce(lib: Library, cfg: Config, api: BotApi, timeoutSec: number, log: IngestLog): Promise<number> {
  const updates = (await api.updates(lib.offset, timeoutSec)).sort((a, b) => a.update_id - b.update_id);
  if (!updates.length) return 0;
  let added = 0;
  const tmp = join(cfg.dataDir, "incoming");
  await mkdir(tmp, { recursive: true });
  for (const u of updates) {
    const m = u.channel_post;
    if (m && !cfg.tgChannelId) log(`пост з каналу «${m.chat.title ?? ""}», TG_CHANNEL_ID=${m.chat.id}`);
    const v = m && channelPosts([u], cfg.tgChannelId).length ? videoOf(m) : null;
    if (m && v && !lib.has(refOf(m))) {
      const id = refOf(m);
      const dest = join(tmp, `${m.chat.id}_${m.message_id}.mp4`);
      try {
        await api.fetchFile(v.fileId, dest);
        if (await addVideo(lib, cfg, id, dest, m.caption ?? "", new Date(m.date * 1000), { chatId: String(m.chat.id), messageId: m.message_id }, log)) added++;
        attempts.delete(id);
      } catch (e) {
        const n = (attempts.get(id) ?? 0) + 1;
        attempts.set(id, n);
        log(`не вдалося забрати ${id} (спроба ${n}): ${e instanceof Error ? e.message : String(e)}`);
        if (n < 3) {
          lib.offset = u.update_id;
          lib.save();
          return added;
        }
      } finally {
        await rm(dest, { force: true });
      }
    }
    lib.offset = u.update_id + 1;
  }
  lib.save();
  return added;
}
