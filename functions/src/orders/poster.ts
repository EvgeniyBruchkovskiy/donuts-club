import type { Order, OrderStatus } from "../menu/model.js";
import type { CreateIncomingOrderInput, TransactionState } from "../poster/types.js";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** Four characters the guest and the barista can match up ("#K7Q2"). */
export function orderCode(id: string): string {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  let out = "";
  for (let i = 0; i < 4; i++) {
    out += ALPHABET[h % ALPHABET.length];
    h = Math.floor(h / ALPHABET.length);
  }
  return out;
}

/**
 * Poster has no table field: the first line of the comment tells the barista where and how, and the
 * «QR-МЕНЮ» mark sets these orders apart from Glovo's in the till's online-order list.
 */
export function posterComment(order: Pick<Order, "id" | "type" | "tableName" | "comment" | "payment">): string {
  const where = order.type === "takeaway" ? "🥡 З собою" : order.tableName ? `🪑 ${order.tableName} · На місці` : "🍽 На місці";
  const paid = order.payment.method === "online" && order.payment.paid ? " · Оплачено онлайн" : "";
  const head = `📱 QR-МЕНЮ · ${where} · #${orderCode(order.id)}${paid}`;
  return order.comment ? `${head}\n💬 ${order.comment}` : head;
}

export function incomingOrder(order: Order): CreateIncomingOrderInput {
  return {
    spot_id: order.spotId,
    // Glovo comes in as delivery (3); ours is «в закладі» (1) or «навинос» (2).
    service_mode: order.type === "takeaway" ? 2 : 1,
    phone: `+${order.phone}`,
    ...(order.name ? { first_name: order.name } : {}),
    comment: posterComment(order),
    products: order.lines.map((l) => ({
      product_id: l.productId,
      count: l.count,
      ...(l.variantId !== undefined ? { modificator_id: l.variantId } : {}),
      ...(l.modifierIds.length ? { modification: JSON.stringify(l.modifierIds.map((m) => ({ m, a: 1 }))) } : {}),
    })),
    ...(order.payment.method === "online" && order.payment.paid ? { payment: { type: 1 as const, sum: order.total, currency: "UAH" as const } } : {}),
  };
}

const RANK: Record<OrderStatus, number> = { pending: 0, failed: 0, sent: 1, accepted: 2, ready: 3, done: 4, rejected: 4 };

/**
 * Poster's view → ours, never moving backwards (a barista's «Готово» stays until the check closes).
 * Poster: 0 new, 1 accepted, 7 rejected; a closed check means the order was handed over.
 */
export function nextStatus(current: OrderStatus, posterStatus: number, tx: TransactionState | null): OrderStatus {
  let s: OrderStatus = current;
  if (posterStatus === 7) s = "rejected";
  else if (tx === "closed") s = "done";
  else if (tx === "deleted") s = "rejected";
  else if (posterStatus === 1) s = "accepted";
  else s = "sent";
  if (RANK[s] < RANK[current]) return current;
  return s;
}

/** Retries after a failed send; past the last one the guest is sent to the till for good. */
export const RETRY_DELAYS_MS = [20_000, 60_000, 120_000, 240_000];

/** "Y-m-d H:i:s" in Kyiv, for incomingOrders.getIncomingOrders. */
export function posterDateTime(d: Date): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Kyiv", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}
