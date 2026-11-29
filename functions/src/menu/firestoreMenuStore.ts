import { Timestamp, type Firestore, type WriteBatch } from "firebase-admin/firestore";
import type { MenuItem } from "./model.js";
import type { MenuSyncStore, SyncIndex, SyncWrite } from "./sync.js";

// Collections (closed to clients by firestore.rules):
//   posterProducts/{productId}    Poster cache, written by the sync only
//   posterCategories/{categoryId} Poster cache, written by the sync only
//   menuItems/{productId}         our settings per product (drafts created by the sync)
//   menuMeta/sync                 SyncIndex: content hashes, spots, last sync time / error
//   menuMeta/syncLock             lease so overlapping triggers don't sync twice
const BATCH = 400;

export function draftItem(productId: number, now: Date): MenuItem {
  return { productId, sectionId: null, order: 0, visible: true, soldOut: false, dismissed: false, badges: [], upsell: [], createdAt: now };
}

export class FirestoreMenuStore implements MenuSyncStore {
  constructor(private readonly db: Firestore) {}

  async getSyncIndex(): Promise<SyncIndex> {
    const s = await this.db.doc("menuMeta/sync").get();
    if (!s.exists) return { products: {}, categories: {}, spots: [], lastSyncAt: null };
    const d = s.data()!;
    return {
      products: d.products ?? {},
      categories: d.categories ?? {},
      spots: d.spots ?? [],
      lastSyncAt: d.lastSyncAt ? (d.lastSyncAt as Timestamp).toDate() : null,
      ...(d.lastError ? { lastError: d.lastError, lastErrorAt: (d.lastErrorAt as Timestamp).toDate() } : {}),
    };
  }

  async acquireSyncLock(now: Date, leaseMs: number): Promise<boolean> {
    const ref = this.db.doc("menuMeta/syncLock");
    return this.db.runTransaction(async (tx) => {
      const s = await tx.get(ref);
      const until = s.exists ? (s.get("until") as Timestamp).toMillis() : 0;
      if (until > now.getTime()) return false;
      tx.set(ref, { until: Timestamp.fromMillis(now.getTime() + leaseMs) });
      return true;
    });
  }

  async applySync(w: SyncWrite, now: Date): Promise<void> {
    const syncedAt = Timestamp.fromDate(now);
    const ops: ((b: WriteBatch) => void)[] = [
      ...w.upsertProducts.map((p) => (b: WriteBatch) => b.set(this.db.doc(`posterProducts/${p.id}`), { ...p, syncedAt })),
      ...w.deletedProducts.map((id) => (b: WriteBatch) => b.set(this.db.doc(`posterProducts/${id}`), { deleted: true, syncedAt }, { merge: true })),
      ...w.upsertCategories.map((c) => (b: WriteBatch) => b.set(this.db.doc(`posterCategories/${c.id}`), { ...c, syncedAt })),
      ...w.deletedCategories.map((id) => (b: WriteBatch) => b.set(this.db.doc(`posterCategories/${id}`), { deleted: true, syncedAt }, { merge: true })),
    ];
    for (let i = 0; i < ops.length; i += BATCH) {
      const b = this.db.batch();
      ops.slice(i, i + BATCH).forEach((op) => op(b));
      await b.commit();
    }

    if (w.newProducts.length) {
      const refs = w.newProducts.map((id) => this.db.doc(`menuItems/${id}`));
      const existing = await this.db.getAll(...refs);
      const missing = existing.filter((s) => !s.exists).map((s) => Number(s.id));
      for (let i = 0; i < missing.length; i += BATCH) {
        const b = this.db.batch();
        for (const id of missing.slice(i, i + BATCH)) {
          const item = draftItem(id, now);
          b.create(this.db.doc(`menuItems/${id}`), { ...item, createdAt: Timestamp.fromDate(item.createdAt) });
        }
        await b.commit();
      }
    }

    if (ops.length > 0 || w.newProducts.length > 0 || w.spotsChanged) await this.db.doc("menuMeta/public").set({ dirtyAt: syncedAt }, { merge: true });

    const { lastSyncAt, ...rest } = w.index;
    await this.db.doc("menuMeta/sync").set({ ...rest, lastSyncAt: lastSyncAt ? Timestamp.fromDate(lastSyncAt) : null });
    await this.db.doc("menuMeta/syncLock").delete();
  }

  async recordSyncError(message: string, now: Date): Promise<void> {
    await this.db.doc("menuMeta/sync").set({ lastError: message.slice(0, 300), lastErrorAt: Timestamp.fromDate(now) }, { merge: true });
    await this.db.doc("menuMeta/syncLock").delete();
  }
}
