import { createHash } from "node:crypto";
import { mapCategory, mapProduct, mapSpot } from "../poster/menuMapping.js";
import type { PosterMenuApi } from "../poster/types.js";
import type { PosterCategory, PosterProduct, PosterSpot } from "./model.js";

/** What the last sync saw: a content hash per Poster id, so unchanged docs are never rewritten. */
export interface SyncIndex {
  products: Record<string, string>;
  categories: Record<string, string>;
  spots: PosterSpot[];
  lastSyncAt: Date | null;
  lastError?: string;
  lastErrorAt?: Date;
}

export interface SyncWrite {
  upsertProducts: PosterProduct[];
  /** Gone from Poster: flagged `deleted`, never removed (orders and the admin still refer to them). */
  deletedProducts: number[];
  upsertCategories: PosterCategory[];
  deletedCategories: number[];
  /** First seen: get an unplaced menuItems draft unless one exists. */
  newProducts: number[];
  spotsChanged: boolean;
  index: SyncIndex;
}

export interface MenuSyncStore {
  getSyncIndex(): Promise<SyncIndex>;
  /** One sync at a time; the lease frees a lock left by a crashed run. */
  acquireSyncLock(now: Date, leaseMs: number): Promise<boolean>;
  /** Writes the changes and the new index (marking the guest menu stale if anything changed), and releases the lock. */
  applySync(w: SyncWrite, now: Date): Promise<void>;
  /** Records the failure and releases the lock. */
  recordSyncError(message: string, now: Date): Promise<void>;
}

export interface SyncDeps {
  poster: PosterMenuApi;
  menu: MenuSyncStore;
  now: () => Date;
  photoHost: string;
  log: (level: "info" | "warn" | "error", message: string, data: Record<string, unknown>) => void;
}

export interface SyncResult {
  status: "done" | "busy";
  products?: number;
  changed?: number;
  deleted?: number;
  added?: number;
  at?: Date;
}

const LOCK_LEASE_MS = 120_000;
/** In webhook mode the schedule only backs up missed hooks. */
const WEBHOOK_SAFETY_MS = 6 * 3600_000;

const hash = (v: unknown) => createHash("sha1").update(JSON.stringify(v)).digest("hex");

export function shouldScheduledSync(mode: "webhook" | "polling", lastSyncAt: Date | null, now: Date): boolean {
  if (mode === "polling") return true;
  return !lastSyncAt || now.getTime() - lastSyncAt.getTime() >= WEBHOOK_SAFETY_MS;
}

/** Pure diff between what Poster returned and the stored index (unit tested). */
export function diffMenu(products: PosterProduct[], categories: PosterCategory[], spots: PosterSpot[], prev: SyncIndex, now: Date): SyncWrite {
  const index: SyncIndex = { products: {}, categories: {}, spots, lastSyncAt: now };
  const spotsChanged = JSON.stringify(spots) !== JSON.stringify(prev.spots);
  const w: SyncWrite = { upsertProducts: [], deletedProducts: [], upsertCategories: [], deletedCategories: [], newProducts: [], spotsChanged, index };

  for (const p of products) {
    const h = hash(p);
    index.products[p.id] = h;
    if (prev.products[p.id] === undefined) w.newProducts.push(p.id);
    if (prev.products[p.id] !== h) w.upsertProducts.push(p);
  }
  for (const id of Object.keys(prev.products)) if (index.products[id] === undefined) w.deletedProducts.push(Number(id));

  for (const c of categories) {
    const h = hash(c);
    index.categories[c.id] = h;
    if (prev.categories[c.id] !== h) w.upsertCategories.push(c);
  }
  for (const id of Object.keys(prev.categories)) if (index.categories[id] === undefined) w.deletedCategories.push(Number(id));
  return w;
}

/** Pulls categories, products and spots from Poster into the cache. Safe to call from any trigger. */
export async function syncMenu(deps: SyncDeps): Promise<SyncResult> {
  const started = deps.now();
  if (!(await deps.menu.acquireSyncLock(started, LOCK_LEASE_MS))) return { status: "busy" };
  try {
    const [rawCategories, rawProducts, rawSpots] = await Promise.all([deps.poster.getCategories(), deps.poster.getProducts(), deps.poster.getSpots()]);
    const prev = await deps.menu.getSyncIndex();
    const products = rawProducts.map((r) => mapProduct(r, deps.photoHost)).filter((p): p is PosterProduct => p !== null);
    // An empty answer from a menu we know is non-empty is a Poster hiccup, not a closed café.
    if (!products.length && Object.keys(prev.products).length) throw new Error("Poster returned an empty menu");
    const categories = rawCategories.map(mapCategory).filter((c): c is PosterCategory => c !== null);
    const spots = rawSpots.map(mapSpot).filter((s): s is PosterSpot => s !== null);

    const now = deps.now();
    const w = diffMenu(products, categories, spots, prev, now);
    await deps.menu.applySync(w, now);
    const result: SyncResult = { status: "done", products: products.length, changed: w.upsertProducts.length, deleted: w.deletedProducts.length, added: w.newProducts.length, at: now };
    deps.log("info", "menu sync", { ...result, at: undefined, ms: now.getTime() - started.getTime() });
    return result;
  } catch (err) {
    const message = err instanceof Error ? `${err.name}: ${err.message}` : "unknown";
    deps.log("error", "menu sync failed", { error: message });
    await deps.menu.recordSyncError(message, deps.now());
    throw err;
  }
}

/**
 * For webhooks: a hook that lands while another sync runs must still be reflected, so wait for the
 * lock instead of skipping (the running sync may have fetched before this change).
 */
export async function syncMenuWhenFree(deps: SyncDeps, sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)), attempts = 8): Promise<SyncResult> {
  for (let i = 1; ; i++) {
    const r = await syncMenu(deps);
    if (r.status !== "busy" || i >= attempts) return r;
    await sleep(5000);
  }
}
