import type { PosterEventStore } from "../poster/events.js";
import { parseWebhook, verifyWebhook, webhookKey } from "../poster/webhook.js";

/** Framework-free request/response, so the same handlers run in Cloud Functions, tests and the local e2e server. */
export interface ApiRequest {
  method: string;
  path: string;
  query: Record<string, string | undefined>;
  headers: Record<string, string | undefined>;
  body: unknown;
}

export interface ApiResponse {
  status: number;
  headers?: Record<string, string>;
  body?: unknown;
}

export interface ApiDeps {
  events: PosterEventStore;
  /** Poster developer app secret; empty until the app exists, and then every hook is refused. */
  posterAppSecret: string;
  now: () => Date;
  log: (level: "info" | "warn" | "error", message: string, data: Record<string, unknown>) => void;
}

const NO_STORE = { "Cache-Control": "no-store" };
const json = (status: number, body: unknown): ApiResponse => ({ status, headers: NO_STORE, body });

/**
 * Poster webhook: verified, journaled in posterEvents and acknowledged at once; the
 * posterEvent trigger does the work. Duplicates (Poster retries) are acknowledged too.
 */
async function posterWebhook(req: ApiRequest, deps: ApiDeps): Promise<ApiResponse> {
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

export async function handleApi(req: ApiRequest, deps: ApiDeps): Promise<ApiResponse> {
  const method = req.method.toUpperCase();
  const path = req.path.replace(/\/+$/, "");
  if (path === "/api/poster/webhook") return method === "POST" ? posterWebhook(req, deps) : json(405, { error: "method_not_allowed" });
  return json(404, { error: "not_found" });
}
