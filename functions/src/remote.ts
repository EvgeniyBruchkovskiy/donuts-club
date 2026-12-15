import { MSG, UserError } from "./errors.js";
import type { FeedbackDeps } from "./feedback.js";
import { ONLINE_MS } from "./projector.js";
import { isRemoteKey, rateStep, type ProjectorAccess, type ProjectorProblem, type RemoteInput } from "./store.js";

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

export async function remoteAction(raw: unknown, ip: string, deps: FeedbackDeps): Promise<{ ready: true; access: ProjectorAccess; problem: ProjectorProblem | null }> {
  const now = deps.now();
  const input = parseRemote(raw);
  const allowed = await deps.store.hitRateLimit(`remote:${ip}`, (prev) => rateStep(prev, now.getTime(), RATE.limit, RATE.windowMs));
  if (!allowed) throw new UserError("resource-exhausted", MSG.tooManyRequests);

  const { status, access } = await deps.store.getProjector();
  if (!status || now.getTime() - status.at.getTime() >= ONLINE_MS) throw new UserError("unavailable", MSG.remoteOffline);
  if (status.mode !== "kino") throw new UserError("failed-precondition", MSG.remoteNotKino);
  if (input && "text" in input && access === "tv") throw new UserError("failed-precondition", MSG.remoteTvOnly);
  if (input) await deps.store.pushRemote(input, now);
  return { ready: true, access, problem: status.problem ?? null };
}
