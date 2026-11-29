import type { EventStatus, PosterEventStore } from "../src/poster/events.js";
import type { CreateIncomingOrderInput, IncomingOrderRecord, PosterCategoryRecord, PosterMenuApi, PosterProductRecord, PosterSpotRecord } from "../src/poster/types.js";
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
  orders: CreateIncomingOrderInput[] = [];
  failWith?: Error;
  async getCategories() {
    if (this.failWith) throw this.failWith;
    return this.categories;
  }
  async getProducts() {
    if (this.failWith) throw this.failWith;
    return this.products;
  }
  async getSpots() {
    return this.spots;
  }
  async createIncomingOrder(input: CreateIncomingOrderInput): Promise<IncomingOrderRecord> {
    this.orders.push(input);
    return { incoming_order_id: this.orders.length, spot_id: input.spot_id, status: 0, transaction_id: null };
  }
  async getIncomingOrder(id: number): Promise<IncomingOrderRecord | null> {
    const o = this.orders[id - 1];
    return o ? { incoming_order_id: id, spot_id: o.spot_id, status: 0, transaction_id: null } : null;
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
