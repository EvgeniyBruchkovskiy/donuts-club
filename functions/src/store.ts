/** Server-side state (Firestore in prod, in-memory in tests). Clients never access it directly. */
export interface Profile {
  posterClientId: number;
  /** "created" — registered via the site; "linked" — matched an existing Poster client. */
  source: "created" | "linked";
  createdAt: Date;
}

export interface CacheEntry<T> {
  data: T;
  storedAt: Date;
}

export interface RateWindow {
  windowStart: number;
  count: number;
}

export interface LedgerEntry {
  uid: string;
  clientId: number;
  rule: "welcome" | "birthday" | "game";
  period: string;
  amountUah: number;
  createdAt: Date;
}

export interface LedgerOutcome {
  status: "done" | "failed" | "uncertain";
  finishedAt: Date;
  newBalanceUah?: number;
  error?: string;
}

export type LedgerStatus = "pending" | LedgerOutcome["status"];

/** A started round of the «Глазур» game: a bonus can be claimed against it once. */
export interface GameTicket {
  uid: string;
  startedAt: Date;
  /** For a Firestore TTL policy on `gameTickets` (optional cleanup). */
  expiresAt: Date;
}

/**
 * A guest review from /feedback. `phone` is the digits-only 380… form (not verified by SMS).
 * Reviews with a comment show on the site unless staff set `hidden` from /staff.
 */
export interface Feedback {
  clean: number;
  staff: number;
  comment: string;
  /** «Що б ви хотіли, щоб ми додали в меню?» — for staff only, never shown on the site. */
  wish?: string;
  name?: string;
  phone?: string;
  hidden?: boolean;
  createdAt: Date;
}

export const PROJECTOR_MODES = ["idle", "ps", "kino"] as const;
export type ProjectorMode = (typeof PROJECTOR_MODES)[number];
export const PS4_STATES = ["awake", "standby", "offline", "unknown"] as const;
export type Ps4State = (typeof PS4_STATES)[number];

export const PROJECTOR_PROBLEMS = ["megogo_loading", "megogo_closed", "megogo_signed_out", "megogo_profile"] as const;
export type ProjectorProblem = (typeof PROJECTOR_PROBLEMS)[number];
export const PROJECTOR_ACCESS = ["all", "tvall", "tv"] as const;
export type ProjectorAccess = (typeof PROJECTOR_ACCESS)[number];

export interface ProjectorStatus {
  mode: ProjectorMode;
  ps4: Ps4State;
  idleIn: number;
  at: Date;
  problem?: ProjectorProblem;
}

export interface ProjectorCommand {
  mode: ProjectorMode;
  seq: number;
  at: Date;
}

export interface ProjectorState {
  status: ProjectorStatus | null;
  command: ProjectorCommand | null;
  access: ProjectorAccess;
  pult: PultHolders;
}

export type PultHolders = Record<string, number>;
export const PULT_MAX = 2;
export const PULT_HOLD_MS = 5 * 60_000;
export const PULT_REFRESH_MS = 20_000;

export function liveHolders(raw: unknown, nowMs: number): PultHolders {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const live: PultHolders = {};
  for (const [id, at] of Object.entries(r)) {
    if (typeof at === "number" && Number.isFinite(at) && at <= nowMs + 60_000 && nowMs - at < PULT_HOLD_MS) live[id] = at;
  }
  return live;
}

/** Who may use the guest remote: at most PULT_MAX phones, each held until PULT_HOLD_MS of silence (pure — unit tested). */
export function pultStep(raw: unknown, client: string, nowMs: number, claim: boolean): { allowed: boolean; users: number; next: PultHolders | null } {
  const live = liveHolders(raw, nowMs);
  const count = Object.keys(live).length;
  const held = client in live;
  if (!held && count >= PULT_MAX) return { allowed: false, users: count, next: null };
  if (!claim || (held && nowMs - live[client] < PULT_REFRESH_MS)) return { allowed: true, users: count, next: null };
  return { allowed: true, users: held ? count : count + 1, next: { ...live, [client]: nowMs } };
}

export const REMOTE_KEYS = ["up", "down", "left", "right", "ok", "back", "playpause", "forward", "rewind", "volup", "voldown"] as const;
export type RemoteKey = (typeof REMOTE_KEYS)[number];
export type RemoteInput = { key: RemoteKey } | { text: string };
export type RemoteEvent = RemoteInput & { seq: number };

export function isRemoteKey(v: unknown): v is RemoteKey {
  return typeof v === "string" && (REMOTE_KEYS as readonly string[]).includes(v);
}

export function isProjectorMode(v: unknown): v is ProjectorMode {
  return typeof v === "string" && (PROJECTOR_MODES as readonly string[]).includes(v);
}

export function isProjectorProblem(v: unknown): v is ProjectorProblem {
  return typeof v === "string" && (PROJECTOR_PROBLEMS as readonly string[]).includes(v);
}

export function isProjectorAccess(v: unknown): v is ProjectorAccess {
  return typeof v === "string" && (PROJECTOR_ACCESS as readonly string[]).includes(v);
}

export function isPs4State(v: unknown): v is Ps4State {
  return typeof v === "string" && (PS4_STATES as readonly string[]).includes(v);
}

export interface Store {
  getProfile(uid: string): Promise<Profile | null>;
  setProfile(uid: string, profile: Profile): Promise<void>;
  getCache<T>(uid: string): Promise<CacheEntry<T> | null>;
  setCache<T>(uid: string, data: T, now: Date): Promise<void>;
  clearCache(uid: string): Promise<void>;
  /** Raw `config/bonusRules` document (validated by parseRules). */
  getBonusRulesRaw(): Promise<unknown>;
  /** Creates `bonusLedger/{key}` as "pending" unless it exists (a "failed" entry may be re-claimed). */
  claimLedger(key: string, entry: LedgerEntry): Promise<boolean>;
  finishLedger(key: string, outcome: LedgerOutcome): Promise<void>;
  /** Ledger entries for the given keys, in order (null where none exists). */
  getLedger(keys: string[]): Promise<({ status: LedgerStatus; amountUah: number } | null)[]>;
  createGameTicket(id: string, t: GameTicket): Promise<void>;
  /** Atomically marks the ticket used; null if it doesn't exist, belongs to someone else or was used. */
  useGameTicket(id: string, uid: string, now: Date): Promise<GameTicket | null>;
  /** uid of the site user linked to a Poster client, if any. */
  findUidByClientId(clientId: number): Promise<string | null>;
  /** Atomically applies `step` to the stored window; returns whether the call is allowed. */
  hitRateLimit(key: string, step: (prev: RateWindow | null) => { allowed: boolean; next: RateWindow }): Promise<boolean>;
  addFeedback(f: Feedback): Promise<void>;
  /** Newest first. */
  listFeedback(limit: number): Promise<(Feedback & { id: string })[]>;
  /** Resolves false when no such review exists. */
  setFeedbackHidden(id: string, hidden: boolean): Promise<boolean>;
  getProjector(): Promise<ProjectorState>;
  sendProjectorCommand(mode: ProjectorMode, now: Date): Promise<ProjectorCommand>;
  setProjectorAccess(access: ProjectorAccess, now: Date): Promise<void>;
  /** Queues the input unless two other phones hold the remote; resolves false then. */
  pushRemote(input: RemoteInput, client: string, now: Date): Promise<boolean>;
  resetPult(): Promise<void>;
}

export const REMOTE_HISTORY = 20;

export function appendRemote(prev: unknown, input: RemoteInput): { seq: number; events: RemoteEvent[] } {
  const p = prev && typeof prev === "object" ? (prev as { seq?: unknown; events?: unknown }) : {};
  const last = Number(p.seq);
  const seq = (Number.isSafeInteger(last) && last > 0 ? last : 0) + 1;
  const kept = Array.isArray(p.events) ? (p.events as RemoteEvent[]).slice(-(REMOTE_HISTORY - 1)) : [];
  return { seq, events: [...kept, { ...input, seq }] };
}

/** Fixed-window limiter step (pure — unit tested). */
export function rateStep(prev: RateWindow | null, nowMs: number, limit: number, windowMs: number) {
  const fresh = !prev || nowMs - prev.windowStart >= windowMs;
  const next: RateWindow = fresh ? { windowStart: nowMs, count: 1 } : { windowStart: prev.windowStart, count: prev.count + 1 };
  return { allowed: next.count <= limit, next };
}

/** Pure decision for claimLedger (unit tested): only a missing or "failed" entry can be claimed. */
export function canClaim(existing: LedgerStatus | null): boolean {
  return existing === null || existing === "failed";
}
