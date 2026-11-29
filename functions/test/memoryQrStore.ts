import { DEFAULT_SETTINGS, type AdminUser, type MenuItem, type MenuSection, type MenuSettings, type Order, type PosterCategory, type PosterProduct, type Table } from "../src/menu/model.js";
import { draftItem } from "../src/menu/firestoreMenuStore.js";
import type { AdminSession, OrderQuery, PhotoStore, PublicMenuDoc, QrStore } from "../src/api/store.js";
import type { SyncIndex, SyncWrite } from "../src/menu/sync.js";
import { rateStep } from "../src/store.js";

const copy = <T>(v: T): T => structuredClone(v);

/** In-memory twin of FirestoreQrStore, for unit tests and the local e2e server. */
export class MemoryQrStore implements QrStore {
  index: SyncIndex = { products: {}, categories: {}, spots: [], lastSyncAt: null };
  products = new Map<number, PosterProduct>();
  categories = new Map<number, PosterCategory>();
  items = new Map<number, MenuItem>();
  sections = new Map<string, MenuSection>();
  settings: MenuSettings = copy(DEFAULT_SETTINGS);
  publicDoc: (PublicMenuDoc & { dirtyAt: Date | null }) | null = null;
  tables = new Map<string, Table>();
  orders = new Map<string, Order>();
  orderKeys = new Map<string, string>();
  admins = new Map<string, AdminUser>();
  sessions = new Map<string, AdminSession>();
  rate = new Map<string, { windowStart: number; count: number }>();
  lockedUntil = 0;
  writes: SyncWrite[] = [];

  async getSyncIndex() {
    return copy(this.index);
  }
  async acquireSyncLock(now: Date, leaseMs: number) {
    if (this.lockedUntil > now.getTime()) return false;
    this.lockedUntil = now.getTime() + leaseMs;
    return true;
  }
  async applySync(w: SyncWrite, now: Date) {
    this.writes.push(w);
    for (const p of w.upsertProducts) this.products.set(p.id, copy(p));
    for (const id of w.deletedProducts) this.products.set(id, { ...this.products.get(id)!, deleted: true });
    for (const c of w.upsertCategories) this.categories.set(c.id, copy(c));
    for (const id of w.deletedCategories) this.categories.set(id, { ...this.categories.get(id)!, deleted: true });
    for (const id of w.newProducts) if (!this.items.has(id)) this.items.set(id, draftItem(id, now));
    if (w.upsertProducts.length || w.deletedProducts.length || w.upsertCategories.length || w.newProducts.length || w.spotsChanged) await this.markMenuDirty(now);
    this.index = copy(w.index);
    this.lockedUntil = 0;
  }
  async recordSyncError(message: string, now: Date) {
    this.index = { ...this.index, lastError: message, lastErrorAt: now };
    this.lockedUntil = 0;
  }

  async listProducts() {
    return [...this.products.values()].map(copy);
  }
  async listCategories() {
    return [...this.categories.values()].map(copy);
  }
  async listItems() {
    return [...this.items.values()].map(copy);
  }
  async getItem(id: number) {
    const i = this.items.get(id);
    return i ? copy(i) : null;
  }
  async saveItem(item: MenuItem) {
    this.items.set(item.productId, copy(item));
  }
  async saveItemOrder(updates: { productId: number; sectionId: string | null; order: number }[]) {
    for (const u of updates) {
      const i = this.items.get(u.productId);
      if (i) this.items.set(u.productId, { ...i, sectionId: u.sectionId, order: u.order });
    }
  }
  async listSections() {
    return [...this.sections.values()].map(copy);
  }
  async saveSection(s: MenuSection) {
    this.sections.set(s.id, copy(s));
  }
  async deleteSection(id: string) {
    this.sections.delete(id);
  }
  async getSettings() {
    return copy(this.settings);
  }
  async saveSettings(s: MenuSettings) {
    this.settings = copy(s);
  }
  async getPublicMenu() {
    return this.publicDoc && this.publicDoc.json ? copy(this.publicDoc) : null;
  }
  async savePublicMenu(doc: PublicMenuDoc) {
    this.publicDoc = { ...copy(doc), dirtyAt: this.publicDoc?.dirtyAt ?? null };
  }
  async markMenuDirty(now: Date) {
    this.publicDoc = { json: this.publicDoc?.json ?? "", builtAt: this.publicDoc?.builtAt ?? new Date(0), dirtyAt: now };
  }
  async listTables() {
    return [...this.tables.values()].map(copy);
  }
  async getTable(id: string) {
    const t = this.tables.get(id);
    return t ? copy(t) : null;
  }
  async getTableByToken(token: string) {
    const t = [...this.tables.values()].find((x) => x.token === token);
    return t ? copy(t) : null;
  }
  async saveTable(t: Table) {
    this.tables.set(t.id, copy(t));
  }
  async deleteTable(id: string) {
    this.tables.delete(id);
  }
  async createOrderOnce(order: Order) {
    const existing = this.orderKeys.get(order.idempotencyKey);
    if (existing && this.orders.has(existing)) return { order: copy(this.orders.get(existing)!), created: false };
    this.orderKeys.set(order.idempotencyKey, order.id);
    this.orders.set(order.id, copy(order));
    return { order: copy(order), created: true };
  }
  async getOrder(id: string) {
    const o = this.orders.get(id);
    return o ? copy(o) : null;
  }
  async saveOrder(order: Order) {
    this.orders.set(order.id, copy(order));
  }
  async listOrders(q: OrderQuery) {
    return [...this.orders.values()]
      .filter((o) => o.createdAt >= q.from && o.createdAt < q.to && (!q.status || o.status === q.status))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, q.limit)
      .map(copy);
  }
  async listActiveOrders(since: Date) {
    return [...this.orders.values()].filter((o) => ["pending", "sent", "accepted", "ready", "failed"].includes(o.status) && o.createdAt >= since).map(copy);
  }
  async findOrderByPosterTransaction(id: number) {
    const o = [...this.orders.values()].find((x) => x.posterTransactionId === id);
    return o ? copy(o) : null;
  }
  async findOrderByPosterOrder(id: number) {
    const o = [...this.orders.values()].find((x) => x.posterOrderId === id);
    return o ? copy(o) : null;
  }
  async getAdminUser(login: string) {
    const u = this.admins.get(login);
    return u ? copy(u) : null;
  }
  async saveAdminUser(u: AdminUser) {
    this.admins.set(u.login, copy(u));
  }
  async createSession(hash: string, s: AdminSession) {
    this.sessions.set(hash, copy(s));
  }
  async getSession(hash: string) {
    const s = this.sessions.get(hash);
    return s ? copy(s) : null;
  }
  async deleteSession(hash: string) {
    this.sessions.delete(hash);
  }
  async hit(key: string, limit: number, windowMs: number, now: Date) {
    const { allowed, next } = rateStep(this.rate.get(key) ?? null, now.getTime(), limit, windowMs);
    this.rate.set(key, next);
    return allowed;
  }
}

export class MemoryPhotoStore implements PhotoStore {
  files = new Map<string, { bytes: Uint8Array; contentType: string }>();
  async put(name: string, bytes: Uint8Array, contentType: string) {
    this.files.set(name, { bytes, contentType });
  }
  async get(name: string) {
    return this.files.get(name) ?? null;
  }
}
