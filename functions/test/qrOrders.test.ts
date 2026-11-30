import { describe, expect, it } from "vitest";
import type { PublicMenu, PublicOrder } from "../src/api/contract.js";
import { PosterError } from "../src/poster/client.js";
import { incomingOrder, nextStatus, orderCode, posterComment, posterDateTime } from "../src/orders/poster.js";
import { defaultChoice, priceLine } from "../src/orders/pricing.js";
import { handleOrderEvent, watchOrders } from "../src/orders/service.js";
import { openState, sectionShown } from "../src/menu/time.js";
import { harness, seededMenu, type Harness } from "./qrHarness.js";

const KEY = "k".repeat(24);
const cappuccino = { productId: 101, modifierIds: [143, 150], count: 2 };

async function order(h: Harness, over: Record<string, unknown> = {}) {
  return h.call("POST", "/api/orders", { body: { idempotencyKey: KEY, type: "takeaway", phone: "099 123 45 67", lines: [cappuccino], ...over } });
}

describe("guest menu", () => {
  it("shows only placed, visible items Poster sells in the spot", async () => {
    const h = harness();
    await seededMenu(h);
    const r = await h.call("GET", "/api/menu");
    const menu = r.body as PublicMenu;
    expect(r.headers?.["Cache-Control"]).toContain("s-maxage");
    expect(menu.spotId).toBe(1);
    expect(menu.sections.map((s) => [s.id, s.items.map((i) => i.id)])).toEqual([
      ["coffee", [101]],
      ["donuts", [201]],
    ]);
    const coffee = menu.sections[0].items[0];
    expect(coffee).toMatchObject({ name: { uk: "Капучино" }, price: 6500, upsell: [201] });
    expect(coffee.groups[0].options[1]).toEqual({ id: 143, name: "Вівсяне", price: 1500 });
  });

  it("drafts from Poster stay off the menu until placed", async () => {
    const h = harness();
    await seededMenu(h);
    await h.deps.store.saveItem({ ...(await h.deps.store.getItem(201))!, sectionId: null });
    await h.deps.store.markMenuDirty(new Date(h.clock.t + 1));
    h.clock.t += 20_000;
    const menu = (await h.call("GET", "/api/menu")).body as PublicMenu;
    expect(menu.sections.map((s) => s.id)).toEqual(["coffee"]);
  });

  it("names the table for a QR token and refuses unknown tokens", async () => {
    const h = harness();
    await seededMenu(h);
    await h.deps.store.saveTable({ id: "t5", name: "Стіл 5", spotId: 1, token: "tok-table-5", active: true, createdAt: new Date() });
    const ok = await h.call("GET", "/api/menu", { query: { t: "tok-table-5" } });
    expect((ok.body as PublicMenu).table).toEqual({ name: "Стіл 5" });
    expect((await h.call("GET", "/api/menu", { query: { t: "nope-nope" } })).status).toBe(404);
  });
});

describe("pricing", () => {
  const item = {
    id: 1,
    name: { uk: "Лате" },
    badges: [],
    price: 5000,
    soldOut: false,
    upsell: [],
    variants: [
      { id: 7, name: "250 мл", price: 5000 },
      { id: 8, name: "400 мл", price: 7000 },
    ],
    groups: [
      { id: 1, name: "Молоко", min: 1, max: 1, options: [{ id: 10, name: "Коров'яче", price: 0 }, { id: 11, name: "Вівсяне", price: 1500 }] },
      { id: 2, name: "Сиропи", min: 0, max: 2, options: [{ id: 20, name: "Карамель", price: 1000 }, { id: 21, name: "Ваніль", price: 1000 }, { id: 22, name: "Кокос", price: 1000 }] },
    ],
  };

  it("adds variant and modifier prices", () => {
    expect(priceLine(item, { variantId: 8, modifierIds: [11, 20] })).toEqual({ unitPrice: 9500, label: "Лате · 400 мл · Вівсяне · Карамель", variantName: "400 мл", modifierNames: ["Вівсяне", "Карамель"] });
  });

  it("enforces variants and group limits", () => {
    expect(priceLine(item, { modifierIds: [10] })).toBe("variant_required");
    expect(priceLine(item, { variantId: 9, modifierIds: [10] })).toBe("unknown_variant");
    expect(priceLine(item, { variantId: 7, modifierIds: [] })).toBe("group_min");
    expect(priceLine(item, { variantId: 7, modifierIds: [10, 11] })).toBe("group_max");
    expect(priceLine(item, { variantId: 7, modifierIds: [10, 20, 21, 22] })).toBe("group_max");
    expect(priceLine(item, { variantId: 7, modifierIds: [10, 99] })).toBe("unknown_modifier");
    expect(priceLine(item, { variantId: 7, modifierIds: [10, 10] })).toBe("unknown_modifier");
  });

  it("starts a sheet with the cheapest variant and required options", () => {
    expect(defaultChoice(item)).toEqual({ variantId: 7, modifierIds: [10] });
  });
});

describe("creating an order", () => {
  it("prices on the server and sends Poster a readable comment and modifications", async () => {
    const h = harness();
    await seededMenu(h);
    await h.deps.store.saveTable({ id: "t5", name: "Стіл 5", spotId: 1, token: "tok-table-5", active: true, createdAt: new Date() });
    const r = await order(h, { tableToken: "tok-table-5", type: "takeaway", comment: "Без цукру", name: "Оля" });
    expect(r.status).toBe(201);
    const o = (r.body as { order: PublicOrder }).order;
    expect(o).toMatchObject({ status: "sent", type: "here", tableName: "Стіл 5", total: 2 * (6500 + 1500 + 1000) });
    const sent = h.deps.poster.orders[0];
    expect(sent).toMatchObject({
      spot_id: 1,
      phone: "+380991234567",
      first_name: "Оля",
      products: [{ product_id: 101, count: 2, modification: '[{"m":143,"a":1},{"m":150,"a":1}]' }],
    });
    expect(sent.comment).toBe(`📱 QR-МЕНЮ · 🪑 Стіл 5 · На місці · #${o.code}\n💬 Без цукру`);
    expect(sent.payment).toBeUndefined();
  });

  it("is idempotent: a double tap creates one order", async () => {
    const h = harness();
    await seededMenu(h);
    const a = await order(h);
    const b = await order(h);
    expect((a.body as { order: PublicOrder }).order.id).toBe((b.body as { order: PublicOrder }).order.id);
    expect(h.deps.poster.orders).toHaveLength(1);
  });

  it("ignores prices from the client and refuses broken lines", async () => {
    const h = harness();
    await seededMenu(h);
    expect((await order(h, { lines: [{ ...cappuccino, unitPrice: 1 }] })).status).toBe(201);
    const h2 = harness();
    await seededMenu(h2);
    expect((await order(h2, { lines: [{ productId: 101, modifierIds: [], count: 1 }] })).body).toMatchObject({ error: "bad_line", problem: "group_min" });
    expect((await order(h2, { lines: [{ productId: 301, modifierIds: [], count: 1 }] })).body).toMatchObject({ error: "unavailable" });
    expect((await order(h2, { phone: "12345" })).body).toMatchObject({ error: "bad_phone" });
    expect((await order(h2, { lines: [] })).status).toBe(400);
  });

  it("refuses sold-out items, closed hours and switched-off ordering", async () => {
    const h = harness();
    await seededMenu(h);
    await h.deps.store.saveItem({ ...(await h.deps.store.getItem(201))!, soldOut: true });
    await h.deps.store.markMenuDirty(new Date(h.clock.t + 1));
    h.clock.t += 20_000;
    expect((await order(h, { lines: [{ productId: 201, modifierIds: [], count: 1 }] })).body).toMatchObject({ error: "sold_out", productId: 201 });

    h.clock.t = Date.parse("2026-11-30T20:30:00Z"); // 22:30 Kyiv
    expect((await order(h)).body).toMatchObject({ error: "closed" });

    const h2 = harness();
    await seededMenu(h2);
    await h2.deps.store.saveSettings({ ...(await h2.deps.store.getSettings()), ordersEnabled: false });
    await h2.deps.store.markMenuDirty(new Date(h2.clock.t + 1));
    h2.clock.t += 20_000;
    expect((await order(h2)).body).toMatchObject({ error: "orders_off" });
  });

  it("requires App Check where it is on", async () => {
    const h = harness();
    await seededMenu(h);
    h.deps.verifyAppCheck = async (t) => t === "good";
    expect((await order(h)).status).toBe(403);
    expect((await order(h, { appCheckToken: "good" })).status).toBe(201);
  });

  it("rate-limits by phone", async () => {
    const h = harness();
    await seededMenu(h);
    for (let i = 0; i < 5; i++) expect((await order(h, { idempotencyKey: `key-${i}`.padEnd(20, "x"), phone: "0991234567" })).status).toBe(201);
    expect((await order(h, { idempotencyKey: "key-6".padEnd(20, "x") })).status).toBe(429);
  });
});

describe("when Poster fails", () => {
  it("keeps the order as failed, tells the guest it is retrying, and sends it later", async () => {
    const h = harness();
    await seededMenu(h);
    h.deps.poster.failOrderWith = new PosterError("Poster error 30", 30, "incomingOrders.createIncomingOrder");
    const o = ((await order(h)).body as { order: PublicOrder }).order;
    expect(o).toMatchObject({ status: "failed", retrying: true });
    h.deps.poster.failOrderWith = undefined;
    h.clock.t += 25_000;
    const view = (await h.call("GET", `/api/orders/${o.id}`)).body as PublicOrder;
    expect(view.status).toBe("sent");
    expect(h.deps.poster.orders).toHaveLength(1);
  });

  it("gives up after the last retry so a late order never surprises the barista", async () => {
    const h = harness();
    await seededMenu(h);
    h.deps.poster.failOrderWith = new PosterError("Poster error 30", 30, "incomingOrders.createIncomingOrder");
    const o = ((await order(h)).body as { order: PublicOrder }).order;
    for (let i = 0; i < 6; i++) {
      h.clock.t += 5 * 60_000;
      await watchOrders(h.deps);
    }
    const view = (await h.call("GET", `/api/orders/${o.id}`)).body as PublicOrder;
    expect(view).toMatchObject({ status: "failed", retrying: false });
  });

  it("after a timeout finds the order Poster did create instead of sending it twice", async () => {
    const h = harness();
    await seededMenu(h);
    h.deps.poster.loseOrderResponse = true;
    const o = ((await order(h)).body as { order: PublicOrder }).order;
    expect(o.status).toBe("failed");
    h.deps.poster.loseOrderResponse = false;
    h.clock.t += 25_000;
    await watchOrders(h.deps);
    expect(h.deps.poster.orders).toHaveLength(1);
    expect((await h.deps.store.getOrder(o.id))?.status).toBe("sent");
    expect((await h.deps.store.getOrder(o.id))?.posterOrderId).toBe(1);
  });
});

describe("order status", () => {
  it("follows the till: accepted, then done when the check closes", async () => {
    const h = harness();
    await seededMenu(h);
    const o = ((await order(h)).body as { order: PublicOrder }).order;
    h.deps.poster.accept(1, 555);
    h.clock.t += 6_000;
    expect(((await h.call("GET", `/api/orders/${o.id}`)).body as PublicOrder).status).toBe("accepted");
    h.deps.poster.transactions.set(555, "closed");
    h.clock.t += 2_000;
    expect(((await h.call("GET", `/api/orders/${o.id}`)).body as PublicOrder).status).toBe("accepted");
    h.clock.t += 4_000;
    expect(((await h.call("GET", `/api/orders/${o.id}`)).body as PublicOrder).status).toBe("done");
  });

  it("moves on Poster webhooks too", async () => {
    const h = harness({ syncMode: "webhook" });
    await seededMenu(h);
    const o = ((await order(h)).body as { order: PublicOrder }).order;
    h.deps.poster.orders[0].status = 7;
    await handleOrderEvent({ account: "a", object: "incoming_order", objectId: "1", action: "changed", time: "1" }, h.deps);
    expect((await h.deps.store.getOrder(o.id))?.status).toBe("rejected");
  });

  it("never moves backwards", () => {
    expect(nextStatus("ready", 1, "open")).toBe("ready");
    expect(nextStatus("ready", 1, "closed")).toBe("done");
    expect(nextStatus("sent", 0, null)).toBe("sent");
    expect(nextStatus("sent", 1, null)).toBe("accepted");
    expect(nextStatus("accepted", 7, null)).toBe("rejected");
    expect(nextStatus("accepted", 1, "deleted")).toBe("rejected");
  });

  it("unknown ids are 404", async () => {
    const h = harness();
    expect((await h.call("GET", "/api/orders/nope-nope-nope")).status).toBe(404);
  });
});

describe("Poster payload helpers", () => {
  const base = { id: "abcdefgh", comment: undefined, tableName: undefined, payment: { method: "till" as const } };
  it("formats the comment for the barista", () => {
    const code = orderCode("abcdefgh");
    expect(code).toMatch(/^[A-Z2-9]{4}$/);
    expect(posterComment({ ...base, type: "takeaway" })).toBe(`📱 QR-МЕНЮ · 🥡 З собою · #${code}`);
    expect(posterComment({ ...base, type: "here" })).toBe(`📱 QR-МЕНЮ · 🍽 На місці · #${code}`);
    expect(posterComment({ ...base, type: "here", tableName: "Стіл 2" })).toBe(`📱 QR-МЕНЮ · 🪑 Стіл 2 · На місці · #${code}`);
  });

  it("adds payment only for paid online orders, in kopecks", () => {
    const o = {
      id: "abcdefgh",
      idempotencyKey: KEY,
      spotId: 1,
      type: "takeaway" as const,
      phone: "380991234567",
      lines: [{ productId: 201, variantId: 7, modifierIds: [], count: 1, name: "x", unitPrice: 8000 }],
      total: 8000,
      status: "pending" as const,
      payment: { method: "online" as const, provider: "monobank", invoiceId: "inv", pageUrl: "https://pay", paid: true },
      attempts: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const p = incomingOrder(o);
    expect(p.payment).toEqual({ type: 1, sum: 8000, currency: "UAH" });
    expect(p.products[0]).toEqual({ product_id: 201, count: 1, modificator_id: 7 });
    expect(p.comment).toContain("Оплачено онлайн");
    expect(p.service_mode).toBe(2);
    expect(incomingOrder({ ...o, type: "here", payment: { method: "till" } }).service_mode).toBe(1);
  });

  it("formats Poster date-times in Kyiv time", () => {
    expect(posterDateTime(new Date("2026-11-30T08:05:09Z"))).toBe("2026-11-30 10:05:09");
    expect(posterDateTime(new Date("2026-07-01T08:05:09Z"))).toBe("2026-07-01 11:05:09");
  });
});

describe("Kyiv time", () => {
  const hours = { "1": { open: "07:15", close: "21:00" }, "6": { open: "09:00", close: "21:00" } };
  it("knows when the café is open", () => {
    expect(openState(hours, new Date("2026-11-30T08:00:00Z"))).toEqual({ open: true, until: "21:00" });
    expect(openState(hours, new Date("2026-11-30T05:00:00Z"))).toEqual({ open: false, opensAt: "07:15" });
    expect(openState(hours, new Date("2026-11-30T20:00:00Z"))).toEqual({ open: false, opensAt: "09:00", nextDay: 6 });
  });
  it("shows scheduled sections only in their window", () => {
    const breakfast = { from: "08:00", to: "12:00" };
    expect(sectionShown(breakfast, new Date("2026-11-30T08:00:00Z"))).toBe(true);
    expect(sectionShown(breakfast, new Date("2026-11-30T10:00:00Z"))).toBe(false);
    expect(sectionShown({ ...breakfast, days: [6, 7] }, new Date("2026-11-30T08:00:00Z"))).toBe(false);
  });
});
