import * as admin from "../admin/service.js";
import { currentAdmin, SESSION_MS, sessionCookie } from "../admin/session.js";
import { publicMenu } from "../menu/service.js";
import { createOrder, getOrderForGuest, handlePaymentWebhook } from "../orders/service.js";
import { setSoldOut, stopList } from "../pos/stopList.js";
import { verifyPosRequest, type PosCaller } from "../poster/posRequest.js";
import { parseWebhook, verifyWebhook, webhookKey } from "../poster/webhook.js";
import type { QrDeps } from "./deps.js";
import { ApiError } from "./errors.js";

/** Framework-free request/response, so the same handlers run in Cloud Functions, tests and the local e2e server. */
export interface ApiRequest {
  method: string;
  path: string;
  query: Record<string, string | undefined>;
  headers: Record<string, string | undefined>;
  body: unknown;
  rawBody?: Buffer;
  /** Hashed client IP (rate limits). */
  ipKey: string;
  /** Behind HTTPS (cookies get `Secure`). */
  secure: boolean;
}

export interface ApiResponse {
  status: number;
  headers?: Record<string, string>;
  body?: unknown;
  /** Raw bytes (photos). */
  bytes?: Uint8Array;
}

const NO_STORE = { "Cache-Control": "no-store" };
const json = (status: number, body: unknown, headers: Record<string, string> = NO_STORE): ApiResponse => ({ status, headers, body });
const ok = (body: unknown = { ok: true }) => json(200, body);

/**
 * Poster webhook: verified, journaled in posterEvents and acknowledged at once; the
 * posterEvent trigger does the work. Duplicates (Poster retries) are acknowledged too.
 */
async function posterWebhook(req: ApiRequest, deps: QrDeps): Promise<ApiResponse> {
  const parsed = parseWebhook(req.body);
  if (!parsed) return json(400, { error: "bad_request" });
  if (!verifyWebhook(parsed.hook, parsed.verify, deps.posterAppSecret)) {
    deps.log("warn", "poster webhook: bad signature", { object: parsed.hook.object, action: parsed.hook.action });
    return json(403, { error: "forbidden" });
  }
  const fresh = await deps.events.recordEvent(webhookKey(parsed.hook), parsed.hook, deps.now());
  if (!fresh) deps.log("info", "poster webhook: duplicate", { object: parsed.hook.object });
  return json(200, { status: "accept" });
}

/** Our app on the Poster terminal: signed by Poster with the app secret (no cookies, no CORS). */
function posCaller(req: ApiRequest, deps: QrDeps): PosCaller {
  const qs = new URLSearchParams(Object.entries(req.query).filter((e): e is [string, string] => e[1] !== undefined)).toString();
  const url = `${deps.config.publicOrigin}${req.path}${qs ? `?${qs}` : ""}`;
  const caller = verifyPosRequest({ url, headers: req.headers, body: req.body, rawBody: req.rawBody, secret: deps.posterAppSecret, now: deps.now(), account: deps.config.posterAccount });
  if (!caller) {
    deps.log("warn", "pos request: bad signature", { path: req.path, account: req.headers["x-poster-url"] ?? null, hasTime: Boolean(req.headers["x-poster-time"]) });
    throw new ApiError(403, "forbidden");
  }
  return caller;
}

type Route = { method: string; pattern: RegExp; handler: (req: ApiRequest, m: string[], deps: QrDeps) => Promise<ApiResponse> };
type AdminRoute = { method: string; pattern: RegExp; owner?: boolean; handler: (req: ApiRequest, m: string[], a: admin.Admin, deps: QrDeps) => Promise<ApiResponse> };

const PUBLIC: Route[] = [
  { method: "POST", pattern: /^\/api\/poster\/webhook$/, handler: (req, _m, d) => posterWebhook(req, d) },
  {
    method: "GET",
    pattern: /^\/api\/menu$/,
    handler: async (req, _m, d) => {
      const menu = await publicMenu(d, req.query.t || undefined);
      if (!menu) return json(404, { error: "bad_table" }, { "Cache-Control": "public, max-age=30, s-maxage=30" });
      return json(200, { ...menu, ...(d.config.paymentsEnabled && d.payments ? { payOnline: true } : {}) }, { "Cache-Control": "public, max-age=20, s-maxage=30" });
    },
  },
  { method: "POST", pattern: /^\/api\/orders$/, handler: async (req, _m, d) => json(201, await createOrder(req.body, req.ipKey, d)) },
  {
    method: "GET",
    pattern: /^\/api\/orders\/([A-Za-z0-9_-]+)$/,
    handler: async (_req, m, d) => {
      const o = await getOrderForGuest(m[1], d);
      return o ? ok(o) : json(404, { error: "not_found" });
    },
  },
  {
    method: "GET",
    pattern: /^\/api\/photos\/([a-f0-9]{40}\.webp)$/,
    handler: async (_req, m, d) => {
      const p = await d.photos.get(m[1]);
      if (!p) return json(404, { error: "not_found" });
      return { status: 200, headers: { "Content-Type": p.contentType, "Cache-Control": "public, max-age=31536000, immutable" }, bytes: p.bytes };
    },
  },
  { method: "GET", pattern: /^\/api\/pos\/stoplist$/, handler: async (req, _m, d) => (posCaller(req, d), ok(await stopList(d))) },
  {
    method: "POST",
    pattern: /^\/api\/pos\/stoplist\/(\d+)\/(on|off)$/,
    handler: async (req, m, d) => ok(await setSoldOut(Number(m[1]), m[2] === "on", posCaller(req, d), d)),
  },
  {
    method: "POST",
    pattern: /^\/api\/payments\/webhook$/,
    handler: async (req, _m, d) => {
      if (!req.rawBody) return json(400, { error: "bad_request" });
      return (await handlePaymentWebhook(req.rawBody, req.headers, d)) ? ok() : json(400, { error: "bad_signature" });
    },
  },
  {
    method: "POST",
    pattern: /^\/api\/admin\/login$/,
    handler: async (req, _m, d) => {
      const r = await admin.login(req.body, req.ipKey, d);
      return { status: 200, headers: { ...NO_STORE, "Set-Cookie": sessionCookie(r.token, SESSION_MS, req.secure) }, body: { login: r.login, role: r.role } };
    },
  },
];

const ADMIN: AdminRoute[] = [
  { method: "GET", pattern: /^\/api\/admin\/me$/, handler: async (_r, _m, a) => ok({ login: a.login, role: a.role }) },
  {
    method: "POST",
    pattern: /^\/api\/admin\/logout$/,
    handler: async (req, _m, a, d) => {
      await admin.logout(a, d);
      return { status: 200, headers: { ...NO_STORE, "Set-Cookie": sessionCookie("", 0, req.secure) }, body: { ok: true } };
    },
  },
  { method: "POST", pattern: /^\/api\/admin\/password$/, handler: async (req, _m, a, d) => (await admin.changePassword(a, req.body, d), ok()) },
  { method: "GET", pattern: /^\/api\/admin\/menu$/, handler: async (_r, _m, _a, d) => ok(await admin.menuData(d)) },
  { method: "POST", pattern: /^\/api\/admin\/sync$/, handler: async (_r, _m, _a, d) => ok(await admin.runSync(d)) },
  { method: "POST", pattern: /^\/api\/admin\/sections$/, owner: true, handler: async (req, _m, _a, d) => ok(await admin.saveSection(req.body, d)) },
  { method: "POST", pattern: /^\/api\/admin\/sections\/from-poster$/, owner: true, handler: async (_r, _m, _a, d) => ok(await admin.sectionsFromPoster(d)) },
  { method: "PUT", pattern: /^\/api\/admin\/sections\/order$/, owner: true, handler: async (req, _m, _a, d) => (await admin.orderSections(req.body, d), ok()) },
  { method: "DELETE", pattern: /^\/api\/admin\/sections\/([a-z0-9-]+)$/, owner: true, handler: async (_r, m, _a, d) => (await admin.deleteSection(m[1], d), ok()) },
  { method: "PATCH", pattern: /^\/api\/admin\/items\/(\d+)$/, handler: async (req, m, a, d) => ok(await admin.patchItem(a, Number(m[1]), req.body, d)) },
  { method: "PUT", pattern: /^\/api\/admin\/items\/order$/, owner: true, handler: async (req, _m, _a, d) => (await admin.orderItems(req.body, d), ok()) },
  { method: "POST", pattern: /^\/api\/admin\/photos$/, owner: true, handler: async (req, _m, _a, d) => ok(await admin.uploadPhoto(req.body, d)) },
  { method: "PUT", pattern: /^\/api\/admin\/settings$/, owner: true, handler: async (req, _m, _a, d) => ok(await admin.saveSettings(req.body, d)) },
  { method: "GET", pattern: /^\/api\/admin\/tables$/, owner: true, handler: async (_r, _m, _a, d) => ok(await admin.listTables(d)) },
  { method: "POST", pattern: /^\/api\/admin\/tables$/, owner: true, handler: async (req, _m, _a, d) => ok(await admin.createTable(req.body, d)) },
  { method: "PATCH", pattern: /^\/api\/admin\/tables\/([A-Za-z0-9_-]+)$/, owner: true, handler: async (req, m, _a, d) => ok(await admin.updateTable(m[1], req.body, d)) },
  { method: "DELETE", pattern: /^\/api\/admin\/tables\/([A-Za-z0-9_-]+)$/, owner: true, handler: async (_r, m, _a, d) => (await admin.deleteTable(m[1], d), ok()) },
  { method: "POST", pattern: /^\/api\/admin\/tables\/([A-Za-z0-9_-]+)\/reissue$/, owner: true, handler: async (_r, m, _a, d) => ok(await admin.reissueTable(m[1], d)) },
  { method: "GET", pattern: /^\/api\/admin\/orders$/, handler: async (req, _m, _a, d) => ok(await admin.listOrders(req.query, d)) },
  { method: "POST", pattern: /^\/api\/admin\/orders\/([A-Za-z0-9_-]+)\/ready$/, handler: async (_r, m, _a, d) => ok(await admin.readyOrder(m[1], d)) },
  { method: "POST", pattern: /^\/api\/admin\/orders\/([A-Za-z0-9_-]+)\/resend$/, handler: async (_r, m, _a, d) => ok(await admin.resendOrder(m[1], d)) },
];

function match<T extends { method: string; pattern: RegExp }>(routes: T[], method: string, path: string): { route: T; m: string[] } | "method" | null {
  let pathMatched = false;
  for (const route of routes) {
    const m = route.pattern.exec(path);
    if (!m) continue;
    pathMatched = true;
    if (route.method === method) return { route, m };
  }
  return pathMatched ? "method" : null;
}

async function dispatch(req: ApiRequest, deps: QrDeps): Promise<ApiResponse> {
  const method = req.method.toUpperCase();
  const path = req.path.replace(/\/+$/, "");

  const pub = match(PUBLIC, method, path);
  if (pub === "method") return json(405, { error: "method_not_allowed" });
  if (pub) return pub.route.handler(req, pub.m, deps);

  const adm = match(ADMIN, method, path);
  if (adm === "method") return json(405, { error: "method_not_allowed" });
  if (!adm) return json(404, { error: "not_found" });
  // SameSite=Strict already blocks cross-site cookies; the custom header is a second, cheap guard.
  if (method !== "GET" && req.headers["x-requested-with"] !== "dc-admin") return json(403, { error: "csrf" });
  const a = await currentAdmin(deps.store, req.headers.cookie, deps.now());
  if (!a) return json(401, { error: "unauthorized" });
  if (adm.route.owner) admin.requireOwner(a);
  return adm.route.handler(req, adm.m, a, deps);
}

export async function handleApi(req: ApiRequest, deps: QrDeps): Promise<ApiResponse> {
  try {
    return await dispatch(req, deps);
  } catch (err) {
    if (err instanceof ApiError) return json(err.status, { error: err.code, ...err.extra });
    deps.log("error", "api failure", { path: req.path, error: err instanceof Error ? err.name : "unknown", code: (err as { code?: unknown }).code ?? null });
    const posterDown = err instanceof Error && err.name === "PosterError";
    return json(posterDown ? 503 : 500, { error: posterDown ? "poster_down" : "internal" });
  }
}
