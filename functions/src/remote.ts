import { MSG, UserError } from "./errors.js";
import type { FeedbackDeps } from "./feedback.js";
import { ONLINE_MS } from "./projector.js";
import { isRemoteKey, pultStep, rateStep, type ProjectorAccess, type ProjectorProblem, type RemoteInput } from "./store.js";

const TEXT_MAX = 100;
const RATE = { limit: 240, windowMs: 60_000 };

export function parseRemote(raw: unknown): RemoteInput | null {
  const r = (raw ?? {}) as Record<string, unknown>;
  if (r.key !== undefined) {
    if (!isRemoteKey(r.key)) throw new UserError("invalid-argument", MSG.badRemote);
    return { key: r.key };
  }
  if (r.text !== undefined) {
    if (typeof r.text !== "string") throw new UserError("invalid-argument", MSG.badRemoteText);
    const text = r.text.replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim();
    if (!text || [...text].length > TEXT_MAX) throw new UserError("invalid-argument", MSG.badRemoteText);
    return { text };
  }
  return null;
}

const CLIENT = /^[A-Za-z0-9_-]{10,40}$/;

export function parseClient(raw: unknown, ip: string): string {
  const c = (raw ?? {}) as Record<string, unknown>;
  return typeof c.client === "string" && CLIENT.test(c.client) ? c.client : `ip_${ip}`.slice(0, 60);
}

export async function remoteAction(raw: unknown, ip: string, deps: FeedbackDeps): Promise<{ ready: true; access: ProjectorAccess; problem: ProjectorProblem | null; busy: boolean }> {
  const now = deps.now();
  const input = parseRemote(raw);
  const client = parseClient(raw, ip);
  const allowed = await deps.store.hitRateLimit(`remote:${ip}`, (prev) => rateStep(prev, now.getTime(), RATE.limit, RATE.windowMs));
  if (!allowed) throw new UserError("resource-exhausted", MSG.tooManyRequests);

  const { status, access, pult } = await deps.store.getProjector();
  if (!status || now.getTime() - status.at.getTime() >= ONLINE_MS) throw new UserError("unavailable", MSG.remoteOffline);
  if (status.mode !== "kino") throw new UserError("failed-precondition", MSG.remoteNotKino);
  if (input && "text" in input && access !== "all") throw new UserError("failed-precondition", MSG.remoteTvOnly);
  const busy = !pultStep(pult, client, now.getTime(), false).allowed;
  if (input && (busy || !(await deps.store.pushRemote(input, client, now)))) throw new UserError("failed-precondition", MSG.remoteBusy);
  return { ready: true, access, problem: status.problem ?? null, busy };
}
