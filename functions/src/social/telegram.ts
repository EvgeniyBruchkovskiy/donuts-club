import { createHmac } from "node:crypto";
import { UserError } from "../errors.js";
import { approve, editAwaiting, kyivLabel, parseKyivTime, reject } from "./approval.js";
import type { SocialPost } from "./model.js";
import type { ApprovalNotifier, SocialDeps } from "./publisher.js";

export type Fetch = typeof fetch;

export interface BotState {
  mode: "edit" | "time";
  postId: string;
  at: Date;
}

export interface BotConfig {
  token: string;
  ownerChat: string;
  webhookUrl: string;
}

const KIND_LABEL: Record<SocialPost["kind"], string> = {
  video: "🎬 Reels",
  story: "📱 Сторіс",
  image: "🖼 Фото",
  carousel: "🗂 Карусель",
  text: "✍️ Текст",
};

const PLATFORM_LABEL = { instagram: "Instagram", threads: "Threads" } as const;
const VIDEO_LINK_MS = 3 * 24 * 3600_000;
const STATE_TTL_MS = 30 * 60_000;
const OWNER_NAME = "Власник (Telegram)";
const CAPTION_MAX = 1024;
const TEXT_MAX = 4000;

export const webhookSecret = (token: string) => createHmac("sha256", token).update("donuts-approval-webhook").digest("hex").slice(0, 48);

function statusLine(p: SocialPost): string {
  switch (p.status) {
    case "pending_approval":
      return "⏳ Чекає схвалення";
    case "scheduled":
      return `✅ Схвалено${p.approvedBy ? ` — ${p.approvedBy}` : ""}`;
    case "publishing":
      return "🚀 Публікується";
    case "published":
      return "📣 Опубліковано";
    case "failed":
      return "⚠️ Не вийшло — перевірте в застосунку";
    case "expired":
      return "⌛ Час минув — оберіть інший час або відхиліть";
    case "rejected":
      return `❌ Відхилено${p.editedBy ? ` — ${p.editedBy}` : ""}`;
  }
}

export function cardText(p: SocialPost, max: number): string {
  const head = `${KIND_LABEL[p.kind]} → ${p.platforms.map((x) => PLATFORM_LABEL[x]).join(", ")}\n🕒 ${kyivLabel(p.scheduledAt)}`;
  const reason = p.reason ? `\n\n💡 ${p.reason}` : "";
  const tail = `\n\n${statusLine(p)}`;
  const body = p.kind === "story" ? "(сторіс без підпису)" : p.caption;
  const room = max - head.length - reason.length - tail.length - 2;
  const text = body.length > room ? `${body.slice(0, Math.max(0, room - 1))}…` : body;
  return `${head}\n\n${text}${reason}${tail}`;
}

type Button = { text: string; callback_data?: string; url?: string };

export function cardButtons(id: string, p: SocialPost, videoUrl?: string): Button[][] {
  const rows: Button[][] = [];
  if (p.status === "pending_approval") {
    rows.push([
      { text: "✅ Схвалити", callback_data: `a:${id}` },
      { text: "❌ Відхилити", callback_data: `r:${id}` },
    ]);
    rows.push([...(p.kind === "story" ? [] : [{ text: "✏️ Змінити текст", callback_data: `e:${id}` }]), { text: "🕒 Інший час", callback_data: `t:${id}` }]);
  } else if (p.status === "expired") {
    rows.push([
      { text: "🕒 Інший час", callback_data: `t:${id}` },
      { text: "❌ Відхилити", callback_data: `r:${id}` },
    ]);
  }
  if (videoUrl && (p.status === "pending_approval" || p.status === "expired")) rows.push([{ text: "▶️ Переглянути відео", url: videoUrl }]);
  return rows;
}

export class TelegramApi {
  constructor(
    private readonly token: string,
    private readonly fetchFn: Fetch,
  ) {}

  async call<T = unknown>(method: string, body: Record<string, unknown> | FormData): Promise<T> {
    const form = body instanceof FormData;
    const res = await this.fetchFn(`https://api.telegram.org/bot${this.token}/${method}`, {
      method: "POST",
      ...(form ? { body } : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    });
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: T; description?: string };
    if (!json.ok) {
      if (json.description?.includes("message is not modified")) return undefined as T;
      throw new Error(`telegram ${method}: ${json.description ?? res.status}`);
    }
    return json.result as T;
  }
}

export class TelegramApproval implements ApprovalNotifier {
  private readonly api: TelegramApi;

  constructor(
    private readonly cfg: BotConfig,
    private readonly deps: Pick<SocialDeps, "social" | "media" | "log">,
    fetchFn: Fetch,
  ) {
    this.api = new TelegramApi(cfg.token, fetchFn);
  }

  private async videoUrl(p: SocialPost): Promise<string | undefined> {
    const video = p.media.find((m) => m.kind === "video");
    if (!video || p.mediaDeleted) return undefined;
    return this.deps.media.readUrl(video.path, VIDEO_LINK_MS).catch(() => undefined);
  }

  async sync(id: string, p: SocialPost): Promise<void> {
    const markup = { inline_keyboard: cardButtons(id, p, await this.videoUrl(p)) };
    if (!p.approval) {
      if (p.status !== "pending_approval") return;
      await this.ensureWebhook();
      let messageId: number;
      let photo = false;
      if (p.thumb) {
        const form = new FormData();
        form.set("chat_id", this.cfg.ownerChat);
        form.set("caption", cardText(p, CAPTION_MAX));
        form.set("reply_markup", JSON.stringify(markup));
        form.set("photo", new Blob([Buffer.from(p.thumb, "base64")], { type: "image/jpeg" }), "preview.jpg");
        messageId = (await this.api.call<{ message_id: number }>("sendPhoto", form)).message_id;
        photo = true;
      } else {
        messageId = (await this.api.call<{ message_id: number }>("sendMessage", { chat_id: this.cfg.ownerChat, text: cardText(p, TEXT_MAX), reply_markup: markup })).message_id;
      }
      const approval = { chatId: this.cfg.ownerChat, messageId, ...(photo ? { photo } : {}) };
      await this.deps.social.mutatePost(id, (cur) => (cur ? { ...cur, approval } : null));
      return;
    }
    const { chatId, messageId, photo } = p.approval;
    if (photo) await this.api.call("editMessageCaption", { chat_id: chatId, message_id: messageId, caption: cardText(p, CAPTION_MAX), reply_markup: markup });
    else await this.api.call("editMessageText", { chat_id: chatId, message_id: messageId, text: cardText(p, TEXT_MAX), reply_markup: markup });
  }

  async ensureWebhook(): Promise<void> {
    const info = await this.api.call<{ url?: string }>("getWebhookInfo", {});
    if (info?.url === this.cfg.webhookUrl) return;
    await this.api.call("setWebhook", { url: this.cfg.webhookUrl, secret_token: webhookSecret(this.cfg.token), allowed_updates: ["message", "callback_query"], drop_pending_updates: true });
    this.deps.log("info", "social: approval webhook set", {});
  }

  say(text: string): Promise<unknown> {
    return this.api.call("sendMessage", { chat_id: this.cfg.ownerChat, text });
  }

  ask(text: string, placeholder: string): Promise<unknown> {
    return this.api.call("sendMessage", { chat_id: this.cfg.ownerChat, text, reply_markup: { force_reply: true, input_field_placeholder: placeholder } });
  }

  answer(callbackId: string, text: string, alert = false): Promise<unknown> {
    return this.api.call("answerCallbackQuery", { callback_query_id: callbackId, text: text.slice(0, 190), show_alert: alert });
  }
}

interface Update {
  callback_query?: { id: string; data?: string; message?: { chat?: { id?: number } }; from?: { id?: number } };
  message?: { chat?: { id?: number }; text?: string };
}

const errText = (e: unknown) => (e instanceof UserError ? e.message : "Не вдалося — спробуйте в застосунку.");

export async function handleApprovalUpdate(raw: unknown, bot: TelegramApproval, cfg: BotConfig, deps: SocialDeps): Promise<void> {
  const u = (raw ?? {}) as Update;
  const cq = u.callback_query;
  if (cq) {
    if (String(cq.message?.chat?.id ?? cq.from?.id) !== cfg.ownerChat) {
      await bot.answer(cq.id, "Немає доступу.");
      return;
    }
    const m = /^([aret]):([A-Za-z0-9]{1,40})$/.exec(cq.data ?? "");
    if (!m) {
      await bot.answer(cq.id, "Кнопка застаріла.");
      return;
    }
    const [, act, id] = m;
    try {
      if (act === "a") {
        await approve(deps, id, OWNER_NAME);
        await bot.answer(cq.id, "Схвалено ✅");
      } else if (act === "r") {
        await reject(deps, id, OWNER_NAME);
        await bot.answer(cq.id, "Відхилено");
      } else {
        await deps.social.setBotState({ mode: act === "e" ? "edit" : "time", postId: id, at: deps.now() });
        await bot.answer(cq.id, act === "e" ? "Чекаю новий текст" : "Чекаю новий час");
        if (act === "e") await bot.ask("Надішліть новий текст публікації одним повідомленням. /cancel — скасувати.", "Новий текст");
        else await bot.ask("Надішліть час за Києвом: 18:30 або 29.11 18:30. /cancel — скасувати.", "18:30");
      }
    } catch (e) {
      deps.log("warn", "social: approval button failed", { id, act, error: String(e) });
      await bot.answer(cq.id, errText(e), true);
    }
    return;
  }

  const msg = u.message;
  if (!msg || String(msg.chat?.id) !== cfg.ownerChat || typeof msg.text !== "string") return;
  const text = msg.text.trim();
  if (text.startsWith("/start")) {
    await bot.say("Привіт! Сюди приходитимуть чернетки публікацій. Без вашого «Схвалити» нічого не вийде.");
    return;
  }
  const state = await deps.social.getBotState();
  if (text === "/cancel") {
    await deps.social.setBotState(null);
    await bot.say("Скасовано.");
    return;
  }
  if (!state || deps.now().getTime() - state.at.getTime() > STATE_TTL_MS) return;
  try {
    if (state.mode === "edit") {
      await editAwaiting(deps, state.postId, { caption: text }, OWNER_NAME);
      await bot.say("Текст оновлено. Перевірте картку вище й натисніть «Схвалити».");
    } else {
      const t = parseKyivTime(text, deps.now());
      if (!t) {
        await bot.say("Не зрозумів час. Приклад: 18:30 або 29.11 18:30.");
        return;
      }
      await editAwaiting(deps, state.postId, { scheduledAt: t }, OWNER_NAME);
      await bot.say(`Час змінено на ${kyivLabel(t)}. Перевірте картку вище й натисніть «Схвалити».`);
    }
    await deps.social.setBotState(null);
  } catch (e) {
    deps.log("warn", "social: approval reply failed", { error: String(e) });
    await bot.say(errText(e));
  }
}
