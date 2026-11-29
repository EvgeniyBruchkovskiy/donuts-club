import { describe, expect, it } from "vitest";
import { PosterError } from "../src/poster/client.js";
import { shouldScheduledSync, syncMenu, syncMenuWhenFree, type SyncDeps } from "../src/menu/sync.js";
import { FakeMenuPoster, MemoryMenuStore, productRecord } from "./menuFakes.js";

function setup() {
  const poster = new FakeMenuPoster();
  const menu = new MemoryMenuStore();
  let t = Date.parse("2026-11-30T09:00:00Z");
  const logs: unknown[] = [];
  const deps: SyncDeps = { poster, menu, now: () => new Date((t += 1000)), photoHost: "https://joinposter.com", log: (...a) => logs.push(a) };
  return { poster, menu, deps, logs };
}

describe("syncMenu", () => {
  it("caches products, categories and spots and drafts menu items for new products", async () => {
    const { menu, deps } = setup();
    const r = await syncMenu(deps);
    expect(r).toMatchObject({ status: "done", products: 1, changed: 1, added: 1, deleted: 0 });
    expect(menu.products.get(101)?.name).toBe("Капучино");
    expect(menu.categories.get(1)?.name).toBe("Кава");
    expect(menu.index.spots).toEqual([{ id: 1, name: "DONUTS CLUB", address: "Гоголя 80ж" }]);
    expect([...menu.items]).toEqual([101]);
  });

  it("rewrites nothing when Poster has not changed", async () => {
    const { menu, deps } = setup();
    await syncMenu(deps);
    const r = await syncMenu(deps);
    expect(r).toMatchObject({ changed: 0, added: 0, deleted: 0 });
    expect(menu.writes[1].upsertProducts).toEqual([]);
    expect(menu.writes[1].upsertCategories).toEqual([]);
  });

  it("updates changed prices and flags products that left Poster as deleted", async () => {
    const { poster, menu, deps } = setup();
    poster.products = [productRecord(), productRecord({ product_id: "102", product_name: "Лате" })];
    await syncMenu(deps);
    poster.products = [productRecord({ spots: [{ spot_id: "1", price: "7000", visible: "1" }] })];
    const r = await syncMenu(deps);
    expect(r).toMatchObject({ changed: 1, deleted: 1, added: 0 });
    expect(menu.products.get(101)?.spots["1"].price).toBe(7000);
    expect(menu.products.get(102)?.deleted).toBe(true);
  });

  it("a product that comes back is not drafted twice but is undeleted", async () => {
    const { poster, menu, deps } = setup();
    await syncMenu(deps);
    poster.products = [productRecord({ product_id: "102" })];
    await syncMenu(deps);
    poster.products = [productRecord(), productRecord({ product_id: "102" })];
    await syncMenu(deps);
    expect(menu.products.get(101)?.deleted).toBe(false);
    expect(menu.writes[2].newProducts).toEqual([101]);
  });

  it("refuses an empty menu when products were known, keeping the cache", async () => {
    const { poster, menu, deps } = setup();
    await syncMenu(deps);
    poster.products = [];
    await expect(syncMenu(deps)).rejects.toThrow("empty menu");
    expect(menu.products.get(101)?.deleted).toBe(false);
    expect(menu.index.lastError).toContain("empty menu");
    expect(menu.lockedUntil).toBe(0);
  });

  it("records Poster failures and releases the lock", async () => {
    const { poster, menu, deps } = setup();
    poster.failWith = new PosterError("Poster timeout", "timeout", "menu.getProducts");
    await expect(syncMenu(deps)).rejects.toBeInstanceOf(PosterError);
    expect(menu.index.lastError).toBe("PosterError: Poster timeout");
    expect(menu.lockedUntil).toBe(0);
  });

  it("skips while another sync holds the lock", async () => {
    const { menu, deps } = setup();
    menu.lockedUntil = Date.parse("2026-11-30T10:00:00Z");
    await expect(syncMenu(deps)).resolves.toEqual({ status: "busy" });
  });

  it("waits for the lock when a webhook asks for a sync", async () => {
    const { menu, deps } = setup();
    menu.lockedUntil = Date.parse("2026-11-30T10:00:00Z");
    let slept = 0;
    const r = await syncMenuWhenFree(deps, async () => {
      slept++;
      menu.lockedUntil = 0;
    });
    expect(slept).toBe(1);
    expect(r.status).toBe("done");
  });
});

describe("shouldScheduledSync", () => {
  const now = new Date("2026-11-30T12:00:00Z");
  it("always runs in polling mode", () => {
    expect(shouldScheduledSync("polling", now, now)).toBe(true);
  });
  it("in webhook mode runs only as a 6-hour safety net", () => {
    expect(shouldScheduledSync("webhook", null, now)).toBe(true);
    expect(shouldScheduledSync("webhook", new Date("2026-11-30T07:00:00Z"), now)).toBe(false);
    expect(shouldScheduledSync("webhook", new Date("2026-11-30T06:00:00Z"), now)).toBe(true);
  });
});
