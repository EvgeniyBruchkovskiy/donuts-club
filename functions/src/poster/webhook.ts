import { createHash, timingSafeEqual } from "node:crypto";

/** A Poster webhook (ru/web/webhooks.md). Sent by a developer app connected to the account. */
export interface PosterWebhook {
  account: string;
  object: string;
  objectId: string;
  action: string;
  /** Unix seconds, as sent. */
  time: string;
  /** Extra payload of some objects, kept exactly as received (it is part of the signature). */
  data?: string;
}

export const MENU_OBJECTS = new Set(["product", "dish", "category"]);
export const ORDER_OBJECTS = new Set(["incoming_order", "transaction"]);

const str = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : undefined);

/** Accepts the JSON (or form) body; null when a required field is missing. */
export function parseWebhook(body: unknown): { hook: PosterWebhook; verify: string } | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  const account = str(b.account);
  const object = str(b.object);
  const objectId = str(b.object_id);
  const action = str(b.action);
  const time = str(b.time);
  const verify = str(b.verify);
  if (!account || !object || !objectId || !action || !time || !verify) return null;
  const data = b.data === undefined || b.data === null ? undefined : typeof b.data === "string" ? b.data : JSON.stringify(b.data);
  return { hook: { account, object, objectId, action, time, ...(data !== undefined ? { data } : {}) }, verify };
}

/** md5 of `account;object;object_id;action;[data;]time;secret` — the order of Poster's reference code. */
export function webhookSignature(h: PosterWebhook, secret: string): string {
  const parts = [h.account, h.object, h.objectId, h.action, ...(h.data !== undefined ? [h.data] : []), h.time, secret];
  return createHash("md5").update(parts.join(";")).digest("hex");
}

export function verifyWebhook(h: PosterWebhook, verify: string, secret: string): boolean {
  if (!secret) return false;
  const a = Buffer.from(webhookSignature(h, secret));
  const b = Buffer.from(verify.toLowerCase());
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Poster re-sends an undelivered hook up to 15 times; the same delivery always maps to the same key. */
export function webhookKey(h: PosterWebhook): string {
  return createHash("sha1").update([h.account, h.object, h.objectId, h.action, h.time, h.data ?? ""].join(";")).digest("hex").slice(0, 32);
}
