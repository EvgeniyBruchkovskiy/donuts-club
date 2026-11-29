import type { EventStatus, PosterEventStore } from "../src/poster/events.js";
import { PosterError } from "../src/poster/client.js";
import type { CreateIncomingOrderInput, IncomingOrderRecord, PosterCategoryRecord, PosterMenuApi, PosterProductRecord, PosterSpotRecord, TransactionState } from "../src/poster/types.js";
import type { PosterWebhook } from "../src/poster/webhook.js";
import type { MenuSyncStore, SyncIndex, SyncWrite } from "../src/menu/sync.js";
import type { PosterCategory, PosterProduct } from "../src/menu/model.js";

export function productRecord(over: Partial<PosterProductRecord> = {}): PosterProductRecord {
  return {
    product_id: "101",
    product_name: "Капучино",
    menu_category_id: "1",
    hidden: "0",
    type: "2",
    photo: "/upload/pos_cdb_1/menu/product_101.jpg",
    photo_origin: "/upload/pos_cdb_1/menu/product_101_original.jpg",
    sort_order: "3",
    weight_flag: "0",
    spots: [{ spot_id: "1", price: "6500", visible: "1" }],
    ...over,
  };
}

export const categoryRecord = (over: Partial<PosterCategoryRecord> = {}): PosterCategoryRecord => ({
  category_id: "1",
  category_name: "Кава",
  parent_category: "0",
  category_hidden: "0",
  sort_order: "1",
  ...over,
});

export class FakeMenuPoster implements PosterMenuApi {
  categories: PosterCategoryRecord[] = [categoryRecord()];
  products: PosterProductRecord[] = [productRecord()];
  spots: PosterSpotRecord[] = [{ spot_id: 1, name: "DONUTS CLUB", address: "Гоголя 80ж" }];
  orders: (CreateIncomingOrderInput & { status: number; transaction_id: number | null })[] = [];
  transactions = new Map<number, TransactionState>();
  failWith?: Error;
  failOrderWith?: Error;
  /** The order is created in Poster, but the answer is lost (a timeout). */
  loseOrderResponse = false;
  calls: string[] = [];

  async getCategories() {
    this.calls.push("getCategories");
    if (this.failWith) throw this.failWith;
    return this.categories;
  }
  async getProducts() {
    this.calls.push("getProducts");
    if (this.failWith) throw this.failWith;
    return this.products;
  }
  async getSpots() {
    return this.spots;
  }
  async createIncomingOrder(input: CreateIncomingOrderInput): Promise<IncomingOrderRecord> {
    this.calls.push("createIncomingOrder");
    if (this.failOrderWith) throw this.failOrderWith;
    this.orders.push({ ...input, status: 0, transaction_id: null });
    if (this.loseOrderResponse) throw new PosterError("Poster timeout", "timeout", "incomingOrders.createIncomingOrder");
    return { incoming_order_id: this.orders.length, spot_id: input.spot_id, status: 0, transaction_id: null };
  }
  async getIncomingOrder(id: number): Promise<IncomingOrderRecord | null> {
    this.calls.push("getIncomingOrder");
    const o = this.orders[id - 1];
    return o ? { incoming_order_id: id, spot_id: o.spot_id, status: o.status, transaction_id: o.transaction_id, comment: o.comment ?? null, phone: o.phone ?? null } : null;
  }
  async getIncomingOrders(): Promise<IncomingOrderRecord[]> {
    this.calls.push("getIncomingOrders");
    return this.orders.map((o, i) => ({ incoming_order_id: i + 1, spot_id: o.spot_id, status: o.status, transaction_id: o.transaction_id, comment: o.comment ?? null, phone: o.phone ?? null }));
  }
  async getTransactionState(id: number): Promise<TransactionState | null> {
    this.calls.push("getTransactionState");
    return this.transactions.get(id) ?? null;
  }
  /** What a barista does on the till. */
  accept(posterOrderId: number, transactionId: number) {
    const o = this.orders[posterOrderId - 1];
    o.status = 1;
    o.transaction_id = transactionId;
    this.transactions.set(transactionId, "open");
  }
}

/** In-memory twin of FirestoreMenuStore. */
export class MemoryMenuStore implements MenuSyncStore {
  index: SyncIndex = { products: {}, categories: {}, spots: [], lastSyncAt: null };
  products = new Map<number, PosterProduct>();
  categories = new Map<number, PosterCategory>();
  items = new Set<number>();
  lockedUntil = 0;
  writes: SyncWrite[] = [];

  async getSyncIndex() {
    return this.index;
  }
  async acquireSyncLock(now: Date, leaseMs: number) {
    if (this.lockedUntil > now.getTime()) return false;
    this.lockedUntil = now.getTime() + leaseMs;
    return true;
  }
  async applySync(w: SyncWrite) {
    this.writes.push(w);
    for (const p of w.upsertProducts) this.products.set(p.id, p);
    for (const id of w.deletedProducts) this.products.set(id, { ...this.products.get(id)!, deleted: true });
    for (const c of w.upsertCategories) this.categories.set(c.id, c);
    for (const id of w.deletedCategories) this.categories.set(id, { ...this.categories.get(id)!, deleted: true });
    for (const id of w.newProducts) this.items.add(id);
    this.index = w.index;
    this.lockedUntil = 0;
  }
  async recordSyncError(message: string, now: Date) {
    this.index = { ...this.index, lastError: message, lastErrorAt: now };
    this.lockedUntil = 0;
  }
}

export class MemoryEventStore implements PosterEventStore {
  events = new Map<string, PosterWebhook & { status: string; error?: string }>();
  async recordEvent(key: string, hook: PosterWebhook) {
    if (this.events.has(key)) return false;
    this.events.set(key, { ...hook, status: "new" });
    return true;
  }
  async finishEvent(key: string, status: EventStatus, _now: Date, error?: string) {
    this.events.set(key, { ...this.events.get(key)!, status, ...(error ? { error } : {}) });
  }
}
