import { z } from "zod";
import type { QrDeps } from "../api/deps.js";
import { ApiError, bad } from "../api/errors.js";
import type { PublicOrder } from "../api/contract.js";
import type { Order, OrderLine } from "../menu/model.js";
import { loadBuiltMenu } from "../menu/service.js";
import { openState, sectionShown } from "../menu/time.js";
import { normalizePhone, maskPhone } from "../phone.js";
import { PosterError } from "../poster/client.js";
import type { PosterWebhook } from "../poster/webhook.js";
import { findItem, MAX_COUNT, MAX_LINES, priceLine } from "./pricing.js";
import { incomingOrder, nextStatus, orderCode, posterDateTime, RETRY_DELAYS_MS } from "./poster.js";

const ACTIVE = new Set<Order["status"]>(["sent", "accepted", "ready"]);
/** Orders older than this stop being watched. */
const WATCH_MS = 6 * 3600_000;
/** A send that keeps failing is abandoned after this: a late order would only confuse the barista. */
const GIVE_UP_MS = 8 * 60_000;

const lineSchema = z.object({
  productId: z.number().int().positive(),
  variantId: z.number().int().positive().optional(),
  modifierIds: z.array(z.number().int().positive()).max(20).default([]),
  count: z.number().int().min(1).max(MAX_COUNT),
});

const orderSchema = z.object({
  idempotencyKey: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
  tableToken: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/).optional(),
  type: z.enum(["here", "takeaway"]),
  phone: z.string().max(32),
  name: z.string().trim().max(40).optional(),
  comment: z.string().trim().max(300).optional(),
  lines: z.array(lineSchema).min(1).max(MAX_LINES),
  payOnline: z.boolean().optional(),
  appCheckToken: z.string().max(4096).optional(),
});

const RATE = { ip: { limit: 8, windowMs: 10 * 60_000 }, phone: { limit: 5, windowMs: 10 * 60_000 } };

export function publicOrder(o: Order): PublicOrder {
  return {
    id: o.id,
    code: orderCode(o.id),
    status: o.status,
    type: o.type,
    ...(o.tableName ? { tableName: o.tableName } : {}),
    lines: o.lines.map((l) => ({ name: l.name, count: l.count, unitPrice: l.unitPrice })),
    total: o.total,
    createdAt: o.createdAt.toISOString(),
    payment: o.payment.method === "online" ? { method: "online", paid: o.payment.paid, ...(o.payment.paid ? {} : { pageUrl: o.payment.pageUrl }) } : { method: "till", paid: false },
    retrying: o.status === "failed" && Boolean(o.nextAttemptAt),
  };
}

export async function createOrder(raw: unknown, ipKey: string, deps: QrDeps): Promise<{ order: PublicOrder; payUrl?: string }> {
  const parsed = orderSchema.safeParse(raw);
  if (!parsed.success) throw bad("bad_request");
  const input = parsed.data;
  if (deps.verifyAppCheck && !(input.appCheckToken && (await deps.verifyAppCheck(input.appCheckToken)))) throw new ApiError(403, "app_check");

  const phone = normalizePhone(input.phone);
  if (!phone) throw bad("bad_phone");
  const now = deps.now();
  if (!(await deps.store.hit(`qrOrderIp:${ipKey}`, RATE.ip.limit, RATE.ip.windowMs, now))) throw new ApiError(429, "too_many");
  if (!(await deps.store.hit(`qrOrderPhone:${phone}`, RATE.phone.limit, RATE.phone.windowMs, now))) throw new ApiError(429, "too_many");

  const built = await loadBuiltMenu(deps);
  if (!built.settings.ordersEnabled) throw new ApiError(409, "orders_off");
  if (!openState(built.settings.hours, now).open) throw new ApiError(409, "closed");

  const table = input.tableToken ? await deps.store.getTableByToken(input.tableToken) : null;
  if (input.tableToken && (!table || !table.active)) throw new ApiError(409, "bad_table");
  const spotId = table?.spotId ?? built.defaultSpotId;
  if (!spotId) throw new ApiError(409, "orders_off");
  const sections = built.bySpot[String(spotId)] ?? [];

  const lines: OrderLine[] = [];
  for (const l of input.lines) {
    const found = findItem(sections, l.productId);
    if (!found || !sectionShown(found.section.schedule, now)) throw new ApiError(409, "unavailable", { productId: l.productId });
    if (found.item.soldOut) throw new ApiError(409, "sold_out", { productId: l.productId });
    const priced = priceLine(found.item, l);
    if (typeof priced === "string") throw new ApiError(409, "bad_line", { productId: l.productId, problem: priced });
    lines.push({ productId: l.productId, ...(l.variantId !== undefined ? { variantId: l.variantId } : {}), modifierIds: l.modifierIds, count: l.count, name: priced.label, unitPrice: priced.unitPrice });
  }

  const payOnline = Boolean(input.payOnline && deps.payments && deps.config.paymentsEnabled);
  const order: Order = {
    id: deps.randomId(12),
    idempotencyKey: input.idempotencyKey,
    spotId,
    ...(table ? { tableId: table.id, tableName: table.name } : {}),
    type: table ? "here" : input.type,
    phone,
    ...(input.name ? { name: input.name } : {}),
    ...(input.comment ? { comment: input.comment } : {}),
    lines,
    total: lines.reduce((s, l) => s + l.unitPrice * l.count, 0),
    status: "pending",
    payment: { method: "till" },
    attempts: 0,
    createdAt: now,
    updatedAt: now,
  };

  const { order: stored, created } = await deps.store.createOrderOnce(order);
  if (!created) return { order: publicOrder(stored), ...(stored.payment.method === "online" && !stored.payment.paid ? { payUrl: stored.payment.pageUrl } : {}) };
  deps.log("info", "order created", { id: order.id, lines: lines.length, total: order.total, phone: maskPhone(phone), table: order.tableName ?? null });

  if (payOnline && deps.payments) {
    const invoice = await deps.payments.createInvoice({
      orderId: order.id,
      amount: order.total,
      lines: lines.map((l) => ({ name: l.name, qty: l.count, sum: l.unitPrice * l.count })),
      redirectUrl: `${deps.config.publicOrigin}/order/${order.id}`,
      webhookUrl: `${deps.config.publicOrigin}/api/payments/webhook`,
    });
    order.payment = { method: "online", provider: deps.payments.name, invoiceId: invoice.invoiceId, pageUrl: invoice.pageUrl, paid: false };
    await deps.store.saveOrder(order);
    return { order: publicOrder(order), payUrl: invoice.pageUrl };
  }

  return { order: publicOrder(await sendToPoster(order, deps)) };
}

function isUncertain(err: unknown): boolean {
  return err instanceof PosterError && (err.code === "timeout" || err.code === "network" || /^http_5/.test(String(err.code)));
}

/** A previous send timed out: find our order in Poster by the code in its comment before sending again. */
async function findSent(order: Order, deps: QrDeps): Promise<number | null> {
  const from = new Date(order.createdAt.getTime() - 60_000);
  const to = new Date(deps.now().getTime() + 60_000);
  const list = await deps.poster.getIncomingOrders(posterDateTime(from), posterDateTime(to));
  const tag = `#${orderCode(order.id)}`;
  const hit = list.find((o) => typeof o.comment === "string" && o.comment.includes(tag) && (!o.phone || o.phone.replace(/\D/g, "").endsWith(order.phone.slice(-9))));
  return hit ? Number(hit.incoming_order_id) : null;
}

export async function sendToPoster(order: Order, deps: QrDeps): Promise<Order> {
  const now = deps.now();
  const next: Order = { ...order, attempts: order.attempts + 1, updatedAt: now };
  try {
    const existing = order.uncertain ? await findSent(order, deps) : null;
    const posterOrderId = existing ?? Number((await deps.poster.createIncomingOrder(incomingOrder(order))).incoming_order_id);
    Object.assign(next, { status: "sent", posterOrderId, lastCheckedAt: now });
    delete next.nextAttemptAt;
    delete next.uncertain;
    delete next.lastError;
    deps.log("info", "order sent to poster", { id: order.id, posterOrderId, attempt: next.attempts, found: existing !== null });
  } catch (err) {
    const code = err instanceof PosterError ? String(err.code) : err instanceof Error ? err.name : "unknown";
    const delay = RETRY_DELAYS_MS[next.attempts - 1];
    const giveUp = delay === undefined || now.getTime() + delay - order.createdAt.getTime() > GIVE_UP_MS;
    Object.assign(next, { status: "failed", lastError: code, uncertain: Boolean(order.uncertain) || isUncertain(err) });
    if (giveUp) delete next.nextAttemptAt;
    else next.nextAttemptAt = new Date(now.getTime() + delay);
    deps.log("warn", "order send failed", { id: order.id, code, attempt: next.attempts, retry: !giveUp });
  }
  await deps.store.saveOrder(next);
  return next;
}

/** Asks Poster where an order stands (and retries a failed send when due). */
export async function refreshOrder(order: Order, deps: QrDeps): Promise<Order> {
  const now = deps.now();
  if (order.status === "failed") return order.nextAttemptAt && order.nextAttemptAt <= now ? sendToPoster(order, deps) : order;
  if (!ACTIVE.has(order.status) || !order.posterOrderId) return order;
  const po = await deps.poster.getIncomingOrder(order.posterOrderId);
  const next: Order = { ...order, lastCheckedAt: now };
  if (po) {
    const txId = po.transaction_id ? Number(po.transaction_id) : undefined;
    const tx = txId ? await deps.poster.getTransactionState(txId) : null;
    next.status = nextStatus(order.status, Number(po.status), tx);
    if (txId) next.posterTransactionId = txId;
  }
  if (next.status !== order.status) {
    next.updatedAt = now;
    deps.log("info", "order status", { id: order.id, from: order.status, to: next.status });
  }
  await deps.store.saveOrder(next);
  return next;
}

/** The guest's status page polls this; Poster is asked at most every few seconds per order. */
export async function getOrderForGuest(id: string, deps: QrDeps): Promise<PublicOrder | null> {
  if (!/^[A-Za-z0-9_-]{8,40}$/.test(id)) return null;
  let order = await deps.store.getOrder(id);
  if (!order) return null;
  const now = deps.now().getTime();
  const age = now - order.createdAt.getTime();
  const every = deps.config.syncMode === "polling" ? 5_000 : 30_000;
  const stale = !order.lastCheckedAt || now - order.lastCheckedAt.getTime() >= every;
  const dueRetry = order.status === "failed" && order.nextAttemptAt && order.nextAttemptAt.getTime() <= now;
  if (age < WATCH_MS && ((ACTIVE.has(order.status) && stale) || dueRetry)) {
    try {
      order = await refreshOrder(order, deps);
    } catch (err) {
      deps.log("warn", "order refresh failed", { id, error: err instanceof Error ? err.name : "unknown" });
    }
  }
  return publicOrder(order);
}

/** Poster webhooks for online orders and checks. */
export async function handleOrderEvent(hook: PosterWebhook, deps: QrDeps): Promise<void> {
  const id = Number(hook.objectId);
  if (!Number.isFinite(id)) return;
  const order = hook.object === "incoming_order" ? await deps.store.findOrderByPosterOrder(id) : await deps.store.findOrderByPosterTransaction(id);
  if (order) await refreshOrder(order, deps);
}

/** Every minute: due retries, and (polling mode) status of orders nobody is watching. Stale ones are closed. */
export async function watchOrders(deps: QrDeps): Promise<{ checked: number; retried: number; closed: number }> {
  const now = deps.now();
  const active = await deps.store.listActiveOrders(new Date(now.getTime() - 24 * 3600_000));
  let checked = 0;
  let retried = 0;
  let closed = 0;
  for (const o of active) {
    try {
      if (now.getTime() - o.createdAt.getTime() > WATCH_MS) {
        const status = o.status === "accepted" || o.status === "ready" ? "done" : o.status === "pending" && o.payment.method === "online" ? "rejected" : "failed";
        const final: Order = { ...o, status, updatedAt: now, lastError: o.lastError ?? "expired" };
        delete final.nextAttemptAt;
        await deps.store.saveOrder(final);
        closed++;
      } else if (o.status === "failed") {
        if (o.nextAttemptAt && o.nextAttemptAt <= now) {
          await sendToPoster(o, deps);
          retried++;
        }
      } else if (deps.config.syncMode === "polling" && ACTIVE.has(o.status) && (!o.lastCheckedAt || now.getTime() - o.lastCheckedAt.getTime() >= 50_000)) {
        await refreshOrder(o, deps);
        checked++;
      }
    } catch (err) {
      deps.log("warn", "watch order failed", { id: o.id, error: err instanceof Error ? err.name : "unknown" });
    }
  }
  return { checked, retried, closed };
}

/** Barista pressed «Готово» in the admin feed. */
export async function markReady(id: string, deps: QrDeps): Promise<Order> {
  const order = await deps.store.getOrder(id);
  if (!order) throw new ApiError(404, "not_found");
  if (order.status !== "sent" && order.status !== "accepted") throw new ApiError(409, "bad_status");
  const next: Order = { ...order, status: "ready", updatedAt: deps.now() };
  await deps.store.saveOrder(next);
  return next;
}

/** monobank (or another provider) reports a payment: a paid order goes to Poster marked prepaid. */
export async function handlePaymentWebhook(rawBody: Buffer, headers: Record<string, string | undefined>, deps: QrDeps): Promise<boolean> {
  if (!deps.payments) return false;
  const ev = await deps.payments.parseWebhook(rawBody, headers);
  if (!ev) return false;
  const order = await deps.store.getOrder(ev.reference);
  if (!order || order.payment.method !== "online" || order.payment.invoiceId !== ev.invoiceId) return true;
  if (order.payment.paid || order.status !== "pending") return true;
  const now = deps.now();
  if (ev.state === "paid" && ev.amount === order.total) {
    const paid: Order = { ...order, payment: { ...order.payment, paid: true, paidAt: now }, updatedAt: now };
    await deps.store.saveOrder(paid);
    await sendToPoster(paid, deps);
  } else if (ev.state === "failed") {
    await deps.store.saveOrder({ ...order, status: "rejected", lastError: "payment_failed", updatedAt: now });
  }
  return true;
}
