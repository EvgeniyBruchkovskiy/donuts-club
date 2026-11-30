import { describe, expect, it } from "vitest";
import type { AdminMenuData, AdminOrder, AdminTable, PublicMenu } from "../src/api/contract.js";
import { hashPassword, verifyPassword } from "../src/admin/password.js";
import { readCookie, sessionCookie } from "../src/admin/session.js";
import { kyivDayStart } from "../src/admin/service.js";
import { categoryRecord, productRecord } from "./menuFakes.js";
import { adminCookie, harness, seededMenu } from "./qrHarness.js";

const WEBP = "data:image/webp;base64," + Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBPVP8 "), Buffer.alloc(20)]).toString("base64");

describe("passwords and cookies", () => {
  it("hashes with scrypt and verifies", async () => {
    const h = await hashPassword("correct horse battery");
    expect(h).toMatch(/^scrypt\$16384\$8\$1\$/);
    expect(await verifyPassword("correct horse battery", h)).toBe(true);
    expect(await verifyPassword("wrong", h)).toBe(false);
    expect(await verifyPassword("x", "garbage")).toBe(false);
  });

  it("uses the __session cookie Hosting forwards", () => {
    expect(sessionCookie("abc", 60_000, true)).toBe("__session=abc; Path=/; HttpOnly; SameSite=Strict; Max-Age=60; Secure");
    expect(readCookie("a=1; __session=tok; b=2")).toBe("tok");
    expect(readCookie("a=1")).toBeNull();
  });
});

describe("admin auth", () => {
  it("logs in, answers /me and logs out", async () => {
    const h = harness();
    const cookie = await adminCookie(h);
    expect((await h.call("GET", "/api/admin/me", { cookie })).body).toEqual({ login: "owner", role: "owner" });
    expect((await h.call("POST", "/api/admin/logout", { cookie, admin: true })).status).toBe(200);
    expect((await h.call("GET", "/api/admin/me", { cookie })).status).toBe(401);
  });

  it("refuses wrong passwords and locks out after repeated tries", async () => {
    const h = harness();
    await adminCookie(h);
    const bad = () => h.call("POST", "/api/admin/login", { body: { login: "owner", password: "nope" }, ip: "attacker" });
    expect((await bad()).status).toBe(401);
    for (let i = 0; i < 6; i++) await bad();
    expect((await bad()).status).toBe(429);
  });

  it("needs a session and the custom header for changes", async () => {
    const h = harness();
    const cookie = await adminCookie(h);
    expect((await h.call("GET", "/api/admin/menu")).status).toBe(401);
    expect((await h.call("POST", "/api/admin/sync", { cookie })).status).toBe(403);
  });

  it("lets a barista only flip «sold out»", async () => {
    const h = harness();
    await seededMenu(h);
    const cookie = await adminCookie(h, "barista");
    expect((await h.call("PATCH", "/api/admin/items/201", { cookie, admin: true, body: { soldOut: true } })).status).toBe(200);
    expect((await h.call("PATCH", "/api/admin/items/201", { cookie, admin: true, body: { visible: false } })).status).toBe(403);
    expect((await h.call("POST", "/api/admin/sections", { cookie, admin: true, body: { title: { uk: "X" } } })).status).toBe(403);
  });
});

describe("admin menu", () => {
  it("syncs from Poster and lists new products as unplaced drafts", async () => {
    const h = harness();
    const cookie = await adminCookie(h);
    const sync = await h.call("POST", "/api/admin/sync", { cookie, admin: true });
    expect(sync.body).toMatchObject({ status: "done", added: 1 });
    const data = (await h.call("GET", "/api/admin/menu", { cookie })).body as AdminMenuData;
    expect(data.items).toMatchObject([{ productId: 101, sectionId: null, dismissed: false }]);
    expect(data.products[0].name).toBe("Капучино");
    expect(data.sync.lastSyncAt).toBeTruthy();
  });

  it("edits show up on the guest menu straight away", async () => {
    const h = harness();
    await seededMenu(h);
    const cookie = await adminCookie(h);
    await h.call("GET", "/api/menu");
    const r = await h.call("PATCH", "/api/admin/items/101", {
      cookie,
      admin: true,
      body: { title: { uk: "Капучино класичний", en: "Cappuccino" }, description: { uk: "Еспресо і молоко" }, badges: ["hit"], portion: "250 мл" },
    });
    expect(r.status).toBe(200);
    const menu = (await h.call("GET", "/api/menu")).body as PublicMenu;
    expect(menu.sections[0].items[0]).toMatchObject({ name: { uk: "Капучино класичний", en: "Cappuccino" }, badges: ["hit"], portion: "250 мл" });
  });

  it("creates, orders and deletes sections; deleting unplaces its items", async () => {
    const h = harness();
    await seededMenu(h);
    const cookie = await adminCookie(h);
    const created = await h.call("POST", "/api/admin/sections", { cookie, admin: true, body: { title: { uk: "Сніданки" }, icon: "🥐", schedule: { from: "08:00", to: "12:00" } } });
    const id = (created.body as { id: string }).id;
    expect(created.body).toMatchObject({ order: 2, schedule: { from: "08:00", to: "12:00" } });
    await h.call("PUT", "/api/admin/sections/order", { cookie, admin: true, body: { ids: [id, "donuts", "coffee"] } });
    expect((await h.deps.store.listSections()).sort((a, b) => a.order - b.order).map((s) => s.id)).toEqual([id, "donuts", "coffee"]);
    await h.call("DELETE", "/api/admin/sections/donuts", { cookie, admin: true });
    expect((await h.deps.store.getItem(201))?.sectionId).toBeNull();
    expect((await h.call("POST", "/api/admin/sections", { cookie, admin: true, body: { title: { uk: "" } } })).status).toBe(400);
  });

  it("makes sections from Poster categories and only adds what is new on a repeat", async () => {
    const h = harness();
    const spot = (price: string, visible = "1") => [{ spot_id: "1", price, visible }];
    h.deps.poster.categories = [
      categoryRecord({ category_id: "1", category_name: "Кава", sort_order: "2" }),
      categoryRecord({ category_id: "2", category_name: "Донати", sort_order: "1" }),
      categoryRecord({ category_id: "3", category_name: "Службове", category_hidden: "1" }),
      categoryRecord({ category_id: "4", category_name: "Порожня" }),
    ];
    h.deps.poster.products = [
      productRecord({ product_id: "101", product_name: "Лате", menu_category_id: "1", sort_order: "2", spots: spot("7000") }),
      productRecord({ product_id: "102", product_name: "Еспресо", menu_category_id: "1", sort_order: "1", spots: spot("4000") }),
      productRecord({ product_id: "201", product_name: "Шоко бум", menu_category_id: "2", type: "3", spots: spot("8000") }),
      productRecord({ product_id: "202", product_name: "Не продається", menu_category_id: "2", type: "3", spots: spot("8000", "0") }),
      productRecord({ product_id: "301", product_name: "Пакет", menu_category_id: "3", type: "3", spots: spot("100") }),
    ];
    const cookie = await adminCookie(h);
    await h.call("POST", "/api/admin/sync", { cookie, admin: true });
    const run = async () => (await h.call("POST", "/api/admin/sections/from-poster", { cookie, admin: true })).body as { sections: number; items: number };

    expect(await run()).toEqual({ sections: 2, items: 3 });
    const menu = (await h.call("GET", "/api/menu")).body as PublicMenu;
    expect(menu.sections.map((s) => [s.title.uk, s.items.map((i) => i.id)])).toEqual([
      ["Донати", [201]],
      ["Кава", [102, 101]],
    ]);
    expect((await h.deps.store.getItem(202))?.sectionId).toBeNull();
    expect((await h.deps.store.getItem(301))?.sectionId).toBeNull();

    // The owner renames a section and hides a product; a new coffee arrives in Poster.
    const coffee = (await h.deps.store.listSections()).find((s) => s.title.uk === "Кава")!;
    await h.call("POST", "/api/admin/sections", { cookie, admin: true, body: { id: coffee.id, title: { uk: "Кава ☕" } } });
    h.deps.poster.products.push(productRecord({ product_id: "103", product_name: "Флет вайт", menu_category_id: "1", sort_order: "9", spots: spot("7500") }));
    await h.call("POST", "/api/admin/sync", { cookie, admin: true });
    expect(await run()).toEqual({ sections: 0, items: 1 });
    const after = (await h.call("GET", "/api/menu")).body as PublicMenu;
    expect(after.sections.find((s) => s.id === coffee.id)).toMatchObject({ title: { uk: "Кава ☕" } });
    expect(after.sections.find((s) => s.id === coffee.id)!.items.map((i) => i.id)).toEqual([102, 101, 103]);
    expect(await run()).toEqual({ sections: 0, items: 0 });
  });

  it("orders items inside a section", async () => {
    const h = harness();
    await seededMenu(h);
    const cookie = await adminCookie(h);
    await h.call("PUT", "/api/admin/items/order", { cookie, admin: true, body: { sectionId: "coffee", productIds: [201, 101] } });
    const menu = (await h.call("GET", "/api/menu")).body as PublicMenu;
    expect(menu.sections[0].items.map((i) => i.id)).toEqual([201, 101]);
  });

  it("shows Poster's photo until the owner uploads one or hides it", async () => {
    const h = harness();
    await seededMenu(h);
    const cookie = await adminCookie(h);
    const photoOf = async () => ((await h.call("GET", "/api/menu")).body as PublicMenu).sections[0].items.find((i) => i.id === 101)?.photo;
    expect(await photoOf()).toEqual({
      url: "https://joinposter.com/upload/pos_cdb_1/menu/product_101_original.jpg",
      thumb: "https://joinposter.com/upload/pos_cdb_1/menu/product_101.jpg",
    });
    const own = { url: `/api/photos/${"a".repeat(40)}.webp` };
    await h.call("PATCH", "/api/admin/items/101", { cookie, admin: true, body: { photo: own } });
    expect(await photoOf()).toEqual(own);
    await h.call("PATCH", "/api/admin/items/101", { cookie, admin: true, body: { photo: null, noPosterPhoto: true } });
    expect(await photoOf()).toBeUndefined();
    await h.call("PATCH", "/api/admin/items/101", { cookie, admin: true, body: { noPosterPhoto: false } });
    expect((await photoOf())?.thumb).toContain("product_101.jpg");
  });

  it("stores WebP photos by hash and serves them with a long cache", async () => {
    const h = harness();
    const cookie = await adminCookie(h);
    const up = await h.call("POST", "/api/admin/photos", { cookie, admin: true, body: { data: WEBP } });
    const url = (up.body as { url: string }).url;
    expect(url).toMatch(/^\/api\/photos\/[a-f0-9]{40}\.webp$/);
    const got = await h.call("GET", url);
    expect(got.headers?.["Cache-Control"]).toContain("immutable");
    expect(got.bytes?.length).toBeGreaterThan(12);
    expect((await h.call("POST", "/api/admin/photos", { cookie, admin: true, body: { data: "data:image/png;base64,AAAA" } })).status).toBe(400);
  });

  it("validates settings", async () => {
    const h = harness();
    const cookie = await adminCookie(h);
    const s = await h.deps.store.getSettings();
    expect((await h.call("PUT", "/api/admin/settings", { cookie, admin: true, body: { ...s, accent: "pink" } })).status).toBe(400);
    expect((await h.call("PUT", "/api/admin/settings", { cookie, admin: true, body: { ...s, ordersEnabled: true, spotId: 1 } })).status).toBe(200);
  });
});

describe("tables", () => {
  it("creates a table with a QR link and reissues its token", async () => {
    const h = harness();
    await seededMenu(h);
    const cookie = await adminCookie(h);
    const t = (await h.call("POST", "/api/admin/tables", { cookie, admin: true, body: { name: "Стіл 1" } })).body as AdminTable;
    expect(t).toMatchObject({ name: "Стіл 1", spotId: 1, active: true });
    expect(t.url).toBe(`https://donutsclub.kr.ua/t/${t.token}`);
    const r = (await h.call("POST", `/api/admin/tables/${t.id}/reissue`, { cookie, admin: true })).body as AdminTable;
    expect(r.token).not.toBe(t.token);
    expect((await h.call("GET", "/api/menu", { query: { t: t.token } })).status).toBe(404);
    expect((await h.call("GET", "/api/menu", { query: { t: r.token } })).status).toBe(200);
  });
});

describe("orders feed", () => {
  it("lists a Kyiv day's orders and lets the barista mark one ready", async () => {
    const h = harness();
    await seededMenu(h);
    const cookie = await adminCookie(h, "barista");
    await h.call("POST", "/api/orders", { body: { idempotencyKey: "x".repeat(20), type: "takeaway", phone: "0991234567", lines: [{ productId: 201, modifierIds: [], count: 1 }] } });
    const list = (await h.call("GET", "/api/admin/orders", { cookie, query: { day: "2026-11-30" } })).body as AdminOrder[];
    expect(list).toHaveLength(1);
    expect((await h.call("GET", "/api/admin/orders", { cookie, query: { day: "2026-11-29" } })).body).toEqual([]);
    const ready = (await h.call("POST", `/api/admin/orders/${list[0].id}/ready`, { cookie, admin: true })).body as AdminOrder;
    expect(ready.status).toBe("ready");
  });

  it("finds midnight in Kyiv across DST", () => {
    expect(kyivDayStart("2026-11-30").toISOString()).toBe("2026-11-29T22:00:00.000Z");
    expect(kyivDayStart("2026-07-01").toISOString()).toBe("2026-06-30T21:00:00.000Z");
  });
});
