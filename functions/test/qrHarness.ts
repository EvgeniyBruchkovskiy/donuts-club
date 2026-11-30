import type { QrDeps } from "../src/api/deps.js";
import { handleApi, type ApiRequest } from "../src/api/router.js";
import { hashPassword } from "../src/admin/password.js";
import type { QrConfig } from "../src/menu/config.js";
import { syncMenu } from "../src/menu/sync.js";
import { FakeMenuPoster, MemoryEventStore, productRecord } from "./menuFakes.js";
import { MemoryPhotoStore, MemoryQrStore } from "./memoryQrStore.js";

export const SECRET = "fe2bc8e865d8fc2236968ee53c3b2bd5";

/** A Monday at 10:00 Kyiv — the café is open. */
export const OPEN_AT = Date.parse("2026-11-30T08:00:00Z");

export interface Harness {
  deps: QrDeps & { store: MemoryQrStore; poster: FakeMenuPoster; events: MemoryEventStore; photos: MemoryPhotoStore };
  clock: { t: number };
  call: (method: string, path: string, opts?: { body?: unknown; query?: Record<string, string>; cookie?: string; admin?: boolean; ip?: string; headers?: Record<string, string> }) => ReturnType<typeof handleApi>;
}

export function harness(config: Partial<QrConfig> = {}): Harness {
  const clock = { t: OPEN_AT };
  let seq = 0;
  const deps = {
    store: new MemoryQrStore(),
    events: new MemoryEventStore(),
    poster: new FakeMenuPoster(),
    photos: new MemoryPhotoStore(),
    config: { syncMode: "polling", photoHost: "https://joinposter.com", paymentsEnabled: false, publicOrigin: "https://donutsclub.kr.ua", photoBucket: "test", ...config },
    posterAppSecret: SECRET,
    now: () => new Date(clock.t),
    log: () => {},
    randomId: (bytes: number) => `id${String(++seq).padStart(bytes, "0")}`.slice(-Math.max(bytes, 8)),
  } as Harness["deps"];
  const call: Harness["call"] = (method, path, opts = {}) => {
    const req: ApiRequest = {
      method,
      path,
      query: opts.query ?? {},
      headers: { ...(opts.cookie ? { cookie: opts.cookie } : {}), ...(opts.admin ? { "x-requested-with": "dc-admin" } : {}), ...opts.headers },
      body: opts.body,
      ipKey: opts.ip ?? "ip1",
      secure: true,
    };
    return handleApi(req, deps);
  };
  return { deps, clock, call };
}

/** Coffee (tech card with milk group) and a donut, synced, placed in two sections, orders on. */
export async function seededMenu(h: Harness) {
  h.deps.poster.products = [
    productRecord({
      product_id: "101",
      product_name: "Капучино",
      group_modifications: [
        {
          dish_modification_group_id: 29,
          name: "Молоко",
          num_min: 1,
          num_max: 1,
          modifications: [
            { dish_modification_id: 142, name: "Коров'яче", price: 0 },
            { dish_modification_id: 143, name: "Вівсяне", price: 15 },
          ],
        },
        { dish_modification_group_id: 30, name: "Сиропи", num_min: 0, num_max: 2, modifications: [{ dish_modification_id: 150, name: "Карамель", price: 10 }, { dish_modification_id: 151, name: "Ваніль", price: 10 }] },
      ],
    }),
    productRecord({ product_id: "201", product_name: "Шоко бум", type: "3", menu_category_id: "2", spots: [{ spot_id: "1", price: "8000", visible: "1" }] }),
    productRecord({ product_id: "301", product_name: "Схований", type: "3", spots: [{ spot_id: "1", price: "5000", visible: "0" }] }),
  ];
  await syncMenu({ poster: h.deps.poster, menu: h.deps.store, now: h.deps.now, photoHost: h.deps.config.photoHost, log: () => {} });
  const s = h.deps.store;
  await s.saveSection({ id: "coffee", title: { uk: "Кава", en: "Coffee" }, icon: "☕", order: 0, visible: true });
  await s.saveSection({ id: "donuts", title: { uk: "Донати" }, icon: "🍩", order: 1, visible: true });
  for (const [id, section, order] of [[101, "coffee", 0], [201, "donuts", 0], [301, "donuts", 1]] as const) {
    const item = (await s.getItem(id))!;
    await s.saveItem({ ...item, sectionId: section, order, upsell: id === 101 ? [201] : [] });
  }
  await s.saveSettings({ ...(await s.getSettings()), ordersEnabled: true });
  await s.markMenuDirty(h.deps.now());
}

export async function adminCookie(h: Harness, role: "owner" | "barista" = "owner"): Promise<string> {
  const login = role === "owner" ? "owner" : "barista";
  await h.deps.store.saveAdminUser({ login, passwordHash: await hashPassword("correct horse battery"), role, createdAt: new Date(h.clock.t) });
  const r = await h.call("POST", "/api/admin/login", { body: { login, password: "correct horse battery" }, ip: `ip-${role}` });
  return String(r.headers?.["Set-Cookie"]).split(";")[0];
}
