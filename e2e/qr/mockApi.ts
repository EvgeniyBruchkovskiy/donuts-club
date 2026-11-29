/**
 * The real qrApi handlers over in-memory storage and a fake Poster — for `npm run dev:menu` and the
 * Playwright e2e. Never deployed. Demo logins (local only): owner / donuts-admin-demo, barista / donuts-barista-demo.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { hashPassword } from "../../functions/src/admin/password.js";
import type { QrDeps } from "../../functions/src/api/deps.js";
import { handleApi } from "../../functions/src/api/router.js";
import type { MenuItem } from "../../functions/src/menu/model.js";
import { syncMenu } from "../../functions/src/menu/sync.js";
import type { PosterProductRecord } from "../../functions/src/poster/types.js";
import { FakeMenuPoster, MemoryEventStore, productRecord } from "../../functions/test/menuFakes.js";
import { MemoryPhotoStore, MemoryQrStore } from "../../functions/test/memoryQrStore.js";

export const DEMO_LOGINS = { owner: "donuts-admin-demo", barista: "donuts-barista-demo" };

const milk = {
  dish_modification_group_id: 7,
  name: "Молоко",
  num_min: 1,
  num_max: 1,
  modifications: [
    { dish_modification_id: 16, name: "Коров'яче", price: 0, sort_order: 1 },
    { dish_modification_id: 15, name: "Безлактозне", price: 10, sort_order: 2 },
    { dish_modification_id: 17, name: "Вівсяне", price: 25, sort_order: 3 },
    { dish_modification_id: 18, name: "Кокосове", price: 25, sort_order: 4 },
  ],
};
const syrup = {
  dish_modification_group_id: 8,
  name: "Сироп",
  num_min: 0,
  num_max: 2,
  modifications: [
    { dish_modification_id: 30, name: "Карамель", price: 20, sort_order: 1 },
    { dish_modification_id: 31, name: "Ваніль", price: 20, sort_order: 2 },
    { dish_modification_id: 32, name: "Солона карамель", price: 20, sort_order: 3 },
  ],
};
const size = {
  dish_modification_group_id: 9,
  name: "Об'єм",
  num_min: 1,
  num_max: 1,
  modifications: [
    { dish_modification_id: 40, name: "250 мл", price: 0, sort_order: 1 },
    { dish_modification_id: 41, name: "400 мл", price: 15, sort_order: 2 },
  ],
};

type Seed = [id: number, name: string, cat: number, price: number, extra?: Partial<PosterProductRecord>];
const coffee = (id: number, name: string, price: number, groups = [size, milk, syrup]): Seed => [id, name, 1, price, { type: "2", group_modifications: groups }];
const SEED: Seed[] = [
  coffee(101, "Капучино", 65),
  coffee(102, "Лате", 70),
  coffee(103, "Флет вайт", 75),
  coffee(104, "Американо", 50, [size, syrup]),
  coffee(105, "Раф лавандовий", 95),
  coffee(106, "Матча лате", 95),
  coffee(107, "Какао", 70, [size, milk]),
  [201, "Шоко бум", 2, 80],
  [202, "Блу біч", 2, 75],
  [203, "Маршмелоу", 2, 80],
  [204, "Чорничний бум", 2, 85],
  [205, "Дон лимон", 2, 75],
  [206, "Мандаринка", 2, 90],
  [207, "Веселка", 2, 85],
  [301, "Сінамон класичний", 3, 85],
  [302, "Сінамон фісташковий", 3, 110],
  [303, "Сінамон з вишнею", 3, 95],
  [401, "Чай чорний", 4, 45],
  [402, "Гарячий шоколад", 4, 85],
  [501, "Сирник", 5, 70],
];
const PHOTOS: Record<number, string> = {
  101: "/img/a_nutcapp.webp",
  105: "/img/a_raf_lav.webp",
  107: "/img/hotchoc.webp",
  201: "/img/choco.webp",
  202: "/img/blue_beach.webp",
  203: "/img/marshmallow.webp",
  204: "/img/blueberry.webp",
  205: "/img/don_limon.webp",
  206: "/img/mandarin.webp",
  207: "/img/rainbow.webp",
  301: "/img/cin_classic.webp",
  302: "/img/cin_pistachio.webp",
  303: "/img/cin_cherrychoc.webp",
  401: "/img/tea.webp",
  402: "/img/hotchoc.webp",
};

export interface MockApi {
  deps: QrDeps & { store: MemoryQrStore; poster: FakeMenuPoster };
  middleware: (req: IncomingMessage, res: ServerResponse, next: () => void) => void;
}

export async function createMockApi(opts: { auto?: boolean } = {}): Promise<MockApi> {
  let seq = 0;
  const poster = new FakeMenuPoster();
  poster.categories = [
    { category_id: "1", category_name: "Кава", parent_category: "0", category_hidden: "0" },
    { category_id: "2", category_name: "Донати", parent_category: "0", category_hidden: "0" },
    { category_id: "3", category_name: "Сінамони", parent_category: "0", category_hidden: "0" },
    { category_id: "4", category_name: "Напої", parent_category: "0", category_hidden: "0" },
    { category_id: "5", category_name: "Десерти", parent_category: "0", category_hidden: "0" },
  ];
  poster.products = SEED.map(([id, name, cat, price, extra]) =>
    productRecord({ product_id: String(id), product_name: name, menu_category_id: String(cat), type: "3", photo: "", photo_origin: "", spots: [{ spot_id: "1", price: String(price * 100), visible: "1" }], ...extra }),
  );
  const deps = {
    store: new MemoryQrStore(),
    events: new MemoryEventStore(),
    poster,
    photos: new MemoryPhotoStore(),
    config: { syncMode: "polling", photoHost: "https://joinposter.com", paymentsEnabled: false, publicOrigin: process.env.QR_MOCK_ORIGIN || "http://localhost:5174", photoBucket: "mock" },
    posterAppSecret: "mock-secret",
    now: () => new Date(),
    log: () => {},
    randomId: (bytes: number) => Math.random().toString(36).slice(2, 2 + bytes) + String(++seq),
  } as MockApi["deps"];

  await syncMenu({ poster, menu: deps.store, now: deps.now, photoHost: deps.config.photoHost, log: () => {} });
  const sections: [string, string, string, string, number[]][] = [
    ["coffee", "☕", "Кава", "Coffee", [101, 102, 103, 104, 105, 106, 107]],
    ["donuts", "🍩", "Донати", "Donuts", [201, 202, 203, 204, 205, 206, 207]],
    ["cinnamons", "🌀", "Сінамони", "Cinnamon rolls", [301, 302, 303]],
    ["drinks", "🫖", "Не кава", "Not coffee", [401, 402]],
  ];
  for (const [order, [id, icon, uk, en, ids]] of sections.entries()) {
    await deps.store.saveSection({ id, icon, title: { uk, en, ru: uk }, order, visible: true });
    for (const [i, pid] of ids.entries()) {
      const item = (await deps.store.getItem(pid)) as MenuItem;
      await deps.store.saveItem({
        ...item,
        sectionId: id,
        order: i,
        ...(PHOTOS[pid] ? { photo: { url: PHOTOS[pid] } } : {}),
        badges: pid === 206 ? ["new", "seasonal"] : pid === 201 || pid === 101 ? ["hit"] : [],
        ...(id === "donuts" ? { portion: "90 г", description: { uk: "Пухкий донат ручної роботи з авторською глазур'ю" } } : {}),
        ...(id === "coffee" ? { upsell: [201, 301, 206] } : {}),
        soldOut: pid === 204,
      });
    }
  }
  await deps.store.saveSettings({ ...(await deps.store.getSettings()), ordersEnabled: true, spotId: 1, logoUrl: "/img/logofull.webp", hours: Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((d) => [String(d), { open: "00:00", close: "24:00" }])) });
  await deps.store.saveTable({ id: "t5", name: "Стіл 5", spotId: 1, token: "demo-table-5", active: true, createdAt: new Date() });
  await deps.store.saveAdminUser({ login: "owner", passwordHash: await hashPassword(DEMO_LOGINS.owner), role: "owner", createdAt: new Date() });
  await deps.store.saveAdminUser({ login: "barista", passwordHash: await hashPassword(DEMO_LOGINS.barista), role: "barista", createdAt: new Date() });
  await deps.store.markMenuDirty(new Date());

  const born = new Map<number, number>();
  function progress() {
    poster.orders.forEach((o, i) => {
      const id = i + 1;
      if (!born.has(id)) born.set(id, Date.now());
      const age = Date.now() - born.get(id)!;
      if (o.status === 0 && age > 5000) poster.accept(id, 9000 + id);
      if (o.status === 1 && age > 15000) poster.transactions.set(9000 + id, "closed");
    });
  }

  async function readBody(req: IncomingMessage): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    return Buffer.concat(chunks);
  }

  const middleware: MockApi["middleware"] = (req, res, next) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname.startsWith("/__mock/")) {
      void mockControl(url, res);
      return;
    }
    if (!url.pathname.startsWith("/api/") || url.pathname === "/api/reviews") return next();
    void (async () => {
      if (opts.auto) progress();
      const raw = await readBody(req);
      let body: unknown = undefined;
      try {
        body = raw.length ? JSON.parse(raw.toString("utf8")) : undefined;
      } catch {
        body = undefined;
      }
      const out = await handleApi(
        {
          method: req.method ?? "GET",
          path: url.pathname,
          query: Object.fromEntries(url.searchParams),
          headers: Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v])),
          body,
          rawBody: raw,
          ipKey: "local",
          secure: false,
        },
        deps,
      );
      res.statusCode = out.status;
      for (const [k, v] of Object.entries(out.headers ?? {})) res.setHeader(k, v);
      if (out.bytes) res.end(Buffer.from(out.bytes));
      else if (out.body === undefined) res.end();
      else {
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.end(JSON.stringify(out.body));
      }
    })().catch((err) => {
      res.statusCode = 500;
      res.end(String(err));
    });
  };

  /** Test hooks that play the barista on the till. */
  async function mockControl(url: URL, res: ServerResponse) {
    const id = Number(url.searchParams.get("poster"));
    if (url.pathname === "/__mock/accept") poster.accept(id, 9000 + id);
    else if (url.pathname === "/__mock/close") poster.transactions.set(9000 + id, "closed");
    else if (url.pathname === "/__mock/reject") poster.orders[id - 1].status = 7;
    else if (url.pathname === "/__mock/orders") {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(poster.orders));
      return;
    }
    res.end("ok");
  }

  return { deps, middleware };
}
