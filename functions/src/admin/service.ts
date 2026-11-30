import { createHash } from "node:crypto";
import { z } from "zod";
import type { QrDeps } from "../api/deps.js";
import type { AdminMenuData, AdminOrder, AdminTable } from "../api/contract.js";
import { ApiError, bad } from "../api/errors.js";
import { BADGES, type AdminRole, type MenuItem, type MenuSection, type MenuSettings, type Order, type Table } from "../menu/model.js";
import { availableInSpot } from "../poster/menuMapping.js";
import { defaultSpot } from "../menu/publicMenu.js";
import { forgetBuiltMenu } from "../menu/service.js";
import { syncMenu } from "../menu/sync.js";
import { isHhmm } from "../menu/time.js";
import { orderCode, posterDateTime } from "../orders/poster.js";
import { markReady, sendToPoster } from "../orders/service.js";
import { hashPassword, passwordProblem, verifyPassword } from "./password.js";
import { startSession, tokenHash } from "./session.js";

export interface Admin {
  login: string;
  role: AdminRole;
  token: string;
}

const LOGIN_RATE = { limit: 8, windowMs: 15 * 60_000 };

export function requireOwner(admin: Admin): void {
  if (admin.role !== "owner") throw new ApiError(403, "owner_only");
}

async function menuChanged(deps: QrDeps): Promise<void> {
  await deps.store.markMenuDirty(deps.now());
  forgetBuiltMenu(deps);
}

// ---------- auth ----------

const loginSchema = z.object({ login: z.string().trim().toLowerCase().min(1).max(40), password: z.string().min(1).max(200) });

export async function login(raw: unknown, ipKey: string, deps: QrDeps): Promise<{ token: string; role: AdminRole; login: string }> {
  const p = loginSchema.safeParse(raw);
  if (!p.success) throw bad("bad_login");
  const now = deps.now();
  const okIp = await deps.store.hit(`qrAdminIp:${ipKey}`, LOGIN_RATE.limit, LOGIN_RATE.windowMs, now);
  const okLogin = await deps.store.hit(`qrAdminLogin:${p.data.login}`, LOGIN_RATE.limit, LOGIN_RATE.windowMs, now);
  if (!okIp || !okLogin) throw new ApiError(429, "too_many");
  const user = await deps.store.getAdminUser(p.data.login);
  // Hash anyway so a missing login takes as long as a wrong password.
  const valid = await verifyPassword(p.data.password, user?.passwordHash ?? "scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA");
  if (!user || !valid) {
    deps.log("warn", "admin login failed", { login: p.data.login.slice(0, 3) + "…" });
    throw new ApiError(401, "bad_login");
  }
  const token = await startSession(deps.store, user.login, user.role, now);
  deps.log("info", "admin login", { login: user.login, role: user.role });
  return { token, role: user.role, login: user.login };
}

export async function logout(admin: Admin, deps: QrDeps): Promise<void> {
  await deps.store.deleteSession(tokenHash(admin.token));
}

const passwordSchema = z.object({ current: z.string().max(200), next: z.string().max(200) });

export async function changePassword(admin: Admin, raw: unknown, deps: QrDeps): Promise<void> {
  const p = passwordSchema.safeParse(raw);
  if (!p.success) throw bad("bad_request");
  const user = await deps.store.getAdminUser(admin.login);
  if (!user || !(await verifyPassword(p.data.current, user.passwordHash))) throw new ApiError(403, "bad_password");
  const problem = passwordProblem(p.data.next);
  if (problem) throw bad(`password_${problem}`);
  await deps.store.saveAdminUser({ ...user, passwordHash: await hashPassword(p.data.next) });
}

// ---------- menu ----------

export async function menuData(deps: QrDeps): Promise<AdminMenuData> {
  const [sections, items, products, categories, index, settings] = await Promise.all([
    deps.store.listSections(),
    deps.store.listItems(),
    deps.store.listProducts(),
    deps.store.listCategories(),
    deps.store.getSyncIndex(),
    deps.store.getSettings(),
  ]);
  return {
    sections: sections.sort((a, b) => a.order - b.order),
    items,
    products,
    categories,
    spots: index.spots,
    settings,
    sync: {
      lastSyncAt: index.lastSyncAt?.toISOString() ?? null,
      ...(index.lastError ? { lastError: index.lastError, lastErrorAt: index.lastErrorAt?.toISOString() } : {}),
    },
  };
}

export async function runSync(deps: QrDeps) {
  const r = await syncMenu({ poster: deps.poster, menu: deps.store, now: deps.now, photoHost: deps.config.photoHost, log: deps.log });
  forgetBuiltMenu(deps);
  return { ...r, at: r.at?.toISOString() };
}

const text = (max: number) => z.string().trim().max(max);
const localized = (max: number) => z.object({ uk: text(max), en: text(max).optional(), ru: text(max).optional() });
const partialLocalized = (max: number) => z.object({ uk: text(max).optional(), en: text(max).optional(), ru: text(max).optional() });

const sectionSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,40}$/).optional(),
  title: localized(40).refine((t) => t.uk.length > 0),
  icon: text(8).optional(),
  visible: z.boolean().default(true),
  schedule: z
    .object({ from: z.string().refine(isHhmm), to: z.string().refine(isHhmm), days: z.array(z.number().int().min(1).max(7)).max(7).optional() })
    .nullable()
    .optional(),
});

function clean<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== "")) as T;
}

export async function saveSection(raw: unknown, deps: QrDeps): Promise<MenuSection> {
  const p = sectionSchema.safeParse(raw);
  if (!p.success) throw bad("bad_section");
  const sections = await deps.store.listSections();
  const existing = p.data.id ? sections.find((s) => s.id === p.data.id) : undefined;
  const section: MenuSection = {
    id: existing?.id ?? deps.randomId(6).toLowerCase().replace(/[^a-z0-9]/g, "x"),
    title: clean(p.data.title),
    ...(p.data.icon ? { icon: p.data.icon } : {}),
    order: existing?.order ?? sections.reduce((m, s) => Math.max(m, s.order + 1), 0),
    visible: p.data.visible,
    ...(p.data.schedule ? { schedule: clean(p.data.schedule) } : {}),
    ...(existing?.posterCategoryId !== undefined ? { posterCategoryId: existing.posterCategoryId } : {}),
  };
  await deps.store.saveSection(section);
  await menuChanged(deps);
  return section;
}

/**
 * One section per Poster category that sells something in the spot, holding that category's
 * unplaced products in Poster's order. Placed and hidden («Не показувати») items stay where they are,
 * so running it again only adds what is new.
 */
export async function sectionsFromPoster(deps: QrDeps): Promise<{ sections: number; items: number }> {
  const [sections, items, products, categories, index, settings] = await Promise.all([
    deps.store.listSections(),
    deps.store.listItems(),
    deps.store.listProducts(),
    deps.store.listCategories(),
    deps.store.getSyncIndex(),
    deps.store.getSettings(),
  ]);
  const spotId = defaultSpot(settings, index.spots);
  const byId = new Map(products.map((p) => [p.id, p]));
  const sold = (pid: number) => {
    const p = byId.get(pid);
    return p && (spotId === null ? !p.deleted && !p.hidden : availableInSpot(p, spotId)) ? p : null;
  };
  const waiting = items.filter((i) => i.sectionId === null && !i.dismissed && sold(i.productId));
  const cats = categories
    .filter((c) => !c.deleted && !c.hidden && waiting.some((i) => byId.get(i.productId)!.categoryId === c.id))
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, "uk"));

  let order = sections.reduce((m, s) => Math.max(m, s.order + 1), 0);
  let created = 0;
  const placed: { productId: number; sectionId: string; order: number }[] = [];
  for (const c of cats) {
    let section = sections.find((s) => s.posterCategoryId === c.id);
    if (!section) {
      section = { id: deps.randomId(6).toLowerCase().replace(/[^a-z0-9]/g, "x"), title: { uk: c.name.trim().slice(0, 40) || `#${c.id}` }, order: order++, visible: true, posterCategoryId: c.id };
      await deps.store.saveSection(section);
      created++;
    }
    const sid = section.id;
    let next = items.filter((i) => i.sectionId === sid).reduce((m, i) => Math.max(m, i.order + 1), 0);
    waiting
      .map((i) => byId.get(i.productId)!)
      .filter((p) => p.categoryId === c.id)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, "uk"))
      .forEach((p) => placed.push({ productId: p.id, sectionId: sid, order: next++ }));
  }
  if (placed.length) await deps.store.saveItemOrder(placed);
  if (created || placed.length) await menuChanged(deps);
  return { sections: created, items: placed.length };
}

export async function deleteSection(id: string, deps: QrDeps): Promise<void> {
  const items = (await deps.store.listItems()).filter((i) => i.sectionId === id);
  await deps.store.saveItemOrder(items.map((i) => ({ productId: i.productId, sectionId: null, order: 0 })));
  await deps.store.deleteSection(id);
  await menuChanged(deps);
}

const orderSchema = z.object({ ids: z.array(z.string()).max(100) });

export async function orderSections(raw: unknown, deps: QrDeps): Promise<void> {
  const p = orderSchema.safeParse(raw);
  if (!p.success) throw bad("bad_request");
  const sections = new Map((await deps.store.listSections()).map((s) => [s.id, s]));
  for (const [i, id] of p.data.ids.entries()) {
    const s = sections.get(id);
    if (s && s.order !== i) await deps.store.saveSection({ ...s, order: i });
  }
  await menuChanged(deps);
}

const itemPatch = z
  .object({
    sectionId: z.string().nullable(),
    visible: z.boolean(),
    soldOut: z.boolean(),
    dismissed: z.boolean(),
    title: partialLocalized(80),
    description: partialLocalized(400),
    badges: z.array(z.enum(BADGES)).max(BADGES.length),
    portion: text(20),
    upsell: z.array(z.number().int().positive()).max(3),
    photo: z.object({ url: z.string().regex(/^\/api\/photos\/[a-f0-9]{40}\.webp$/), blur: z.string().max(4000).optional() }).nullable(),
    noPosterPhoto: z.boolean(),
  })
  .partial();

/** Baristas may only flip «немає в наявності». */
export async function patchItem(admin: Admin, productId: number, raw: unknown, deps: QrDeps): Promise<MenuItem> {
  const p = itemPatch.safeParse(raw);
  if (!p.success) throw bad("bad_item");
  const keys = Object.keys(p.data);
  if (admin.role !== "owner" && keys.some((k) => k !== "soldOut")) throw new ApiError(403, "owner_only");
  const item = await deps.store.getItem(productId);
  if (!item) throw new ApiError(404, "not_found");
  const { photo, title, description, portion, ...rest } = p.data;
  const next: MenuItem = { ...item, ...rest };
  if (title !== undefined) next.title = clean(title);
  if (description !== undefined) next.description = clean(description);
  if (portion !== undefined) {
    if (portion) next.portion = portion;
    else delete next.portion;
  }
  if (photo === null) delete next.photo;
  else if (photo) next.photo = clean(photo);
  if (rest.sectionId !== undefined && rest.sectionId !== item.sectionId) {
    next.order = (await deps.store.listItems()).filter((i) => i.sectionId === rest.sectionId).reduce((m, i) => Math.max(m, i.order + 1), 0);
    if (rest.sectionId) next.dismissed = false;
  }
  await deps.store.saveItem(next);
  await menuChanged(deps);
  return next;
}

const itemOrderSchema = z.object({ sectionId: z.string().nullable(), productIds: z.array(z.number().int().positive()).max(500) });

export async function orderItems(raw: unknown, deps: QrDeps): Promise<void> {
  const p = itemOrderSchema.safeParse(raw);
  if (!p.success) throw bad("bad_request");
  await deps.store.saveItemOrder(p.data.productIds.map((productId, order) => ({ productId, sectionId: p.data.sectionId, order })));
  await menuChanged(deps);
}

// ---------- photos ----------

const photoSchema = z.object({ data: z.string().max(4_000_000) });
const MAX_PHOTO = 2_500_000;

/** The admin crops and compresses to WebP in the browser; we only check it is a WebP and store it by hash. */
export async function uploadPhoto(raw: unknown, deps: QrDeps): Promise<{ url: string }> {
  const p = photoSchema.safeParse(raw);
  if (!p.success) throw bad("bad_photo");
  const bytes = Buffer.from(p.data.data.replace(/^data:image\/webp;base64,/, ""), "base64");
  const isWebp = bytes.length > 12 && bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP";
  if (!isWebp || bytes.length > MAX_PHOTO) throw bad("bad_photo");
  const name = `${createHash("sha1").update(bytes).digest("hex")}.webp`;
  await deps.photos.put(name, bytes, "image/webp");
  return { url: `/api/photos/${name}` };
}

// ---------- settings ----------

const hoursSchema = z.record(z.string().regex(/^[1-7]$/), z.object({ open: z.string().refine(isHhmm), close: z.string().refine(isHhmm) }));

const settingsSchema = z.object({
  name: text(60).min(1),
  logoUrl: z.string().regex(/^\/(api\/photos\/[a-f0-9]{40}\.webp|img\/[\w.-]+)$/).optional().or(z.literal("")),
  accent: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  hours: hoursSchema,
  ordersEnabled: z.boolean(),
  spotId: z.number().int().positive().nullable(),
  texts: z.object({ greeting: partialLocalized(160).optional(), checkoutHint: partialLocalized(200).optional() }),
});

export async function saveSettings(raw: unknown, deps: QrDeps): Promise<MenuSettings> {
  const p = settingsSchema.safeParse(raw);
  if (!p.success) throw bad("bad_settings");
  const { logoUrl, texts, ...rest } = p.data;
  const settings: MenuSettings = {
    ...rest,
    ...(logoUrl ? { logoUrl } : {}),
    texts: { ...(texts.greeting ? { greeting: clean(texts.greeting) } : {}), ...(texts.checkoutHint ? { checkoutHint: clean(texts.checkoutHint) } : {}) },
  };
  await deps.store.saveSettings(settings);
  await menuChanged(deps);
  return settings;
}

// ---------- tables ----------

export function adminTable(t: Table, origin: string): AdminTable {
  return { ...t, createdAt: t.createdAt.toISOString(), url: `${origin}/t/${t.token}` };
}

const tableSchema = z.object({ name: text(30).min(1), spotId: z.number().int().positive().optional(), active: z.boolean().optional() });

async function spotOrDefault(deps: QrDeps, spotId?: number): Promise<number> {
  if (spotId) return spotId;
  const [settings, index] = await Promise.all([deps.store.getSettings(), deps.store.getSyncIndex()]);
  const id = settings.spotId ?? (index.spots.length === 1 ? index.spots[0].id : null);
  if (!id) throw bad("no_spot");
  return id;
}

export async function createTable(raw: unknown, deps: QrDeps): Promise<AdminTable> {
  const p = tableSchema.safeParse(raw);
  if (!p.success) throw bad("bad_table");
  const t: Table = { id: deps.randomId(6), name: p.data.name, spotId: await spotOrDefault(deps, p.data.spotId), token: deps.randomId(9), active: p.data.active ?? true, createdAt: deps.now() };
  await deps.store.saveTable(t);
  await menuChanged(deps);
  return adminTable(t, deps.config.publicOrigin);
}

export async function updateTable(id: string, raw: unknown, deps: QrDeps): Promise<AdminTable> {
  const p = tableSchema.partial().safeParse(raw);
  if (!p.success) throw bad("bad_table");
  const t = await deps.store.getTable(id);
  if (!t) throw new ApiError(404, "not_found");
  const next: Table = { ...t, ...clean(p.data) };
  await deps.store.saveTable(next);
  await menuChanged(deps);
  return adminTable(next, deps.config.publicOrigin);
}

export async function reissueTable(id: string, deps: QrDeps): Promise<AdminTable> {
  const t = await deps.store.getTable(id);
  if (!t) throw new ApiError(404, "not_found");
  const next = { ...t, token: deps.randomId(9) };
  await deps.store.saveTable(next);
  return adminTable(next, deps.config.publicOrigin);
}

export async function deleteTable(id: string, deps: QrDeps): Promise<void> {
  await deps.store.deleteTable(id);
  await menuChanged(deps);
}

export async function listTables(deps: QrDeps): Promise<AdminTable[]> {
  const tables = await deps.store.listTables();
  return tables.sort((a, b) => a.name.localeCompare(b.name, "uk", { numeric: true })).map((t) => adminTable(t, deps.config.publicOrigin));
}

// ---------- orders ----------

/** 00:00 of a Kyiv calendar day as an instant (handles the DST switch). */
export function kyivDayStart(ymd: string): Date {
  const [y, m, d] = ymd.split("-").map(Number);
  for (const off of [2, 3]) {
    const t = new Date(Date.UTC(y, m - 1, d, -off));
    if (posterDateTime(t) === `${ymd} 00:00:00`) return t;
  }
  return new Date(Date.UTC(y, m - 1, d, -2));
}

export function adminOrder(o: Order): AdminOrder {
  const { createdAt, updatedAt, nextAttemptAt, lastCheckedAt, ...rest } = o;
  const view: Partial<Order> = { ...rest };
  delete view.idempotencyKey;
  return {
    ...(view as Omit<Order, "createdAt" | "updatedAt" | "idempotencyKey">),
    ...(nextAttemptAt ? { nextAttemptAt } : {}),
    ...(lastCheckedAt ? { lastCheckedAt } : {}),
    code: orderCode(o.id),
    createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString(),
  };
}

const ordersQuery = z.object({
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  status: z.enum(["pending", "sent", "accepted", "ready", "done", "rejected", "failed"]).optional(),
});

export async function listOrders(query: Record<string, string | undefined>, deps: QrDeps): Promise<AdminOrder[]> {
  const p = ordersQuery.safeParse(query);
  if (!p.success) throw bad("bad_request");
  const from = kyivDayStart(p.data.day);
  const to = new Date(from.getTime() + 27 * 3600_000);
  const orders = await deps.store.listOrders({ from, to: kyivDayStart(posterDateTime(to).slice(0, 10)), ...(p.data.status ? { status: p.data.status } : {}), limit: 300 });
  return orders.map(adminOrder);
}

export async function readyOrder(id: string, deps: QrDeps): Promise<AdminOrder> {
  return adminOrder(await markReady(id, deps));
}

/** Send a failed order again by hand (e.g. after Poster came back). */
export async function resendOrder(id: string, deps: QrDeps): Promise<AdminOrder> {
  const o = await deps.store.getOrder(id);
  if (!o) throw new ApiError(404, "not_found");
  if (o.status !== "failed") throw new ApiError(409, "bad_status");
  return adminOrder(await sendToPoster(o, deps));
}
