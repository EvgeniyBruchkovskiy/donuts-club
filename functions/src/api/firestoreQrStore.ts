import { Timestamp, type Firestore } from "firebase-admin/firestore";
import { FirestoreMenuStore } from "../menu/firestoreMenuStore.js";
import { DEFAULT_SETTINGS, type AdminUser, type MenuItem, type MenuSection, type MenuSettings, type Order, type PosterCategory, type PosterProduct, type Table } from "../menu/model.js";
import { rateStep } from "../store.js";
import type { AdminSession, OrderQuery, PublicMenuDoc, QrStore } from "./store.js";

// Collections besides those of FirestoreMenuStore (all closed to clients by firestore.rules):
//   menuSections/{id}     our menu sections
//   config/menu           MenuSettings
//   menuMeta/public       the built guest menu (JSON) and when it went stale
//   tables/{id}           tables and their QR tokens
//   orders/{id}           guest orders (id is random and doubles as the guest's link)
//   orderKeys/{key}       idempotency key → order id
//   adminUsers/{login}    admin logins (scrypt hashes)
//   adminSessions/{hash}  sha256 of the session cookie → login, role, expiry
//   rateLimits/{key}      fixed-window counters (shared with the loyalty functions)

const ACTIVE: Order["status"][] = ["pending", "sent", "accepted", "ready", "failed"];

/** Firestore Timestamps back to Dates, one level deep (our docs keep dates at the top level). */
function dates<T>(d: Record<string, unknown>): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(d)) out[k] = v instanceof Timestamp ? v.toDate() : v;
  return out as T;
}

/** Dates to Timestamps and undefined dropped (Firestore rejects undefined). */
function stamps(d: object): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(d)) if (v !== undefined) out[k] = v instanceof Date ? Timestamp.fromDate(v) : v;
  return out;
}

function withoutSyncedAt(d: Record<string, unknown>): Record<string, unknown> {
  const out = { ...d };
  delete out.syncedAt;
  return out;
}

export class FirestoreQrStore extends FirestoreMenuStore implements QrStore {
  constructor(private readonly fs: Firestore) {
    super(fs);
  }

  async listProducts(): Promise<PosterProduct[]> {
    const q = await this.fs.collection("posterProducts").get();
    return q.docs.map((d) => withoutSyncedAt(d.data()) as unknown as PosterProduct);
  }

  async listCategories(): Promise<PosterCategory[]> {
    const q = await this.fs.collection("posterCategories").get();
    return q.docs.map((d) => withoutSyncedAt(d.data()) as unknown as PosterCategory);
  }

  async listItems(): Promise<MenuItem[]> {
    const q = await this.fs.collection("menuItems").get();
    return q.docs.map((d) => dates<MenuItem>(d.data()));
  }

  async getItem(productId: number): Promise<MenuItem | null> {
    const s = await this.fs.doc(`menuItems/${productId}`).get();
    return s.exists ? dates<MenuItem>(s.data()!) : null;
  }

  async saveItem(item: MenuItem): Promise<void> {
    await this.fs.doc(`menuItems/${item.productId}`).set(stamps(item));
  }

  async saveItemOrder(updates: { productId: number; sectionId: string | null; order: number }[]): Promise<void> {
    for (let i = 0; i < updates.length; i += 400) {
      const b = this.fs.batch();
      for (const u of updates.slice(i, i + 400)) b.update(this.fs.doc(`menuItems/${u.productId}`), { sectionId: u.sectionId, order: u.order });
      await b.commit();
    }
  }

  async listSections(): Promise<MenuSection[]> {
    const q = await this.fs.collection("menuSections").get();
    return q.docs.map((d) => d.data() as MenuSection);
  }

  async saveSection(s: MenuSection): Promise<void> {
    await this.fs.doc(`menuSections/${s.id}`).set(stamps(s));
  }

  async deleteSection(id: string): Promise<void> {
    await this.fs.doc(`menuSections/${id}`).delete();
  }

  async getSettings(): Promise<MenuSettings> {
    const s = await this.fs.doc("config/menu").get();
    return s.exists ? { ...DEFAULT_SETTINGS, ...(s.data() as Partial<MenuSettings>) } : { ...DEFAULT_SETTINGS };
  }

  async saveSettings(s: MenuSettings): Promise<void> {
    await this.fs.doc("config/menu").set(stamps(s));
  }

  async getPublicMenu(): Promise<(PublicMenuDoc & { dirtyAt: Date | null }) | null> {
    const s = await this.fs.doc("menuMeta/public").get();
    if (!s.exists || typeof s.get("json") !== "string") return null;
    return { json: s.get("json"), builtAt: (s.get("builtAt") as Timestamp).toDate(), dirtyAt: s.get("dirtyAt") ? (s.get("dirtyAt") as Timestamp).toDate() : null };
  }

  async savePublicMenu(doc: PublicMenuDoc): Promise<void> {
    await this.fs.doc("menuMeta/public").set({ json: doc.json, builtAt: Timestamp.fromDate(doc.builtAt) }, { merge: true });
  }

  async markMenuDirty(now: Date): Promise<void> {
    await this.fs.doc("menuMeta/public").set({ dirtyAt: Timestamp.fromDate(now) }, { merge: true });
  }

  async listTables(): Promise<Table[]> {
    const q = await this.fs.collection("tables").get();
    return q.docs.map((d) => dates<Table>(d.data()));
  }

  async getTable(id: string): Promise<Table | null> {
    const s = await this.fs.doc(`tables/${id}`).get();
    return s.exists ? dates<Table>(s.data()!) : null;
  }

  async getTableByToken(token: string): Promise<Table | null> {
    const q = await this.fs.collection("tables").where("token", "==", token).limit(1).get();
    return q.empty ? null : dates<Table>(q.docs[0].data());
  }

  async saveTable(t: Table): Promise<void> {
    await this.fs.doc(`tables/${t.id}`).set(stamps(t));
  }

  async deleteTable(id: string): Promise<void> {
    await this.fs.doc(`tables/${id}`).delete();
  }

  async createOrderOnce(order: Order): Promise<{ order: Order; created: boolean }> {
    const keyRef = this.fs.doc(`orderKeys/${order.idempotencyKey}`);
    return this.fs.runTransaction(async (tx) => {
      const k = await tx.get(keyRef);
      if (k.exists) {
        const o = await tx.get(this.fs.doc(`orders/${k.get("orderId")}`));
        if (o.exists) return { order: dates<Order>(o.data()!), created: false };
      }
      tx.set(keyRef, { orderId: order.id, createdAt: Timestamp.fromDate(order.createdAt) });
      tx.set(this.fs.doc(`orders/${order.id}`), stamps(order));
      return { order, created: true };
    });
  }

  async getOrder(id: string): Promise<Order | null> {
    const s = await this.fs.doc(`orders/${id}`).get();
    return s.exists ? dates<Order>(s.data()!) : null;
  }

  async saveOrder(order: Order): Promise<void> {
    await this.fs.doc(`orders/${order.id}`).set(stamps(order));
  }

  async listOrders(q: OrderQuery): Promise<Order[]> {
    const snap = await this.fs
      .collection("orders")
      .where("createdAt", ">=", Timestamp.fromDate(q.from))
      .where("createdAt", "<", Timestamp.fromDate(q.to))
      .orderBy("createdAt", "desc")
      .limit(q.limit)
      .get();
    const all = snap.docs.map((d) => dates<Order>(d.data()));
    return q.status ? all.filter((o) => o.status === q.status) : all;
  }

  async listActiveOrders(since: Date): Promise<Order[]> {
    const snap = await this.fs.collection("orders").where("status", "in", ACTIVE).get();
    return snap.docs.map((d) => dates<Order>(d.data())).filter((o) => o.createdAt >= since);
  }

  async findOrderByPosterTransaction(transactionId: number): Promise<Order | null> {
    const q = await this.fs.collection("orders").where("posterTransactionId", "==", transactionId).limit(1).get();
    return q.empty ? null : dates<Order>(q.docs[0].data());
  }

  async findOrderByPosterOrder(posterOrderId: number): Promise<Order | null> {
    const q = await this.fs.collection("orders").where("posterOrderId", "==", posterOrderId).limit(1).get();
    return q.empty ? null : dates<Order>(q.docs[0].data());
  }

  async getAdminUser(login: string): Promise<AdminUser | null> {
    const s = await this.fs.doc(`adminUsers/${login}`).get();
    return s.exists ? dates<AdminUser>(s.data()!) : null;
  }

  async saveAdminUser(u: AdminUser): Promise<void> {
    await this.fs.doc(`adminUsers/${u.login}`).set(stamps(u));
  }

  async createSession(tokenHash: string, s: AdminSession): Promise<void> {
    await this.fs.doc(`adminSessions/${tokenHash}`).create(stamps(s));
  }

  async getSession(tokenHash: string): Promise<AdminSession | null> {
    const s = await this.fs.doc(`adminSessions/${tokenHash}`).get();
    return s.exists ? dates<AdminSession>(s.data()!) : null;
  }

  async deleteSession(tokenHash: string): Promise<void> {
    await this.fs.doc(`adminSessions/${tokenHash}`).delete();
  }

  async hit(key: string, limit: number, windowMs: number, now: Date): Promise<boolean> {
    const ref = this.fs.doc(`rateLimits/${key}`);
    return this.fs.runTransaction(async (tx) => {
      const s = await tx.get(ref);
      const { allowed, next } = rateStep(s.exists ? (s.data() as { windowStart: number; count: number }) : null, now.getTime(), limit, windowMs);
      tx.set(ref, next);
      return allowed;
    });
  }
}
