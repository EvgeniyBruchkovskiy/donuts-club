import { Timestamp, type Firestore } from "firebase-admin/firestore";
import { appendRemote, canClaim, pultStep, type PultHolders, isProjectorAccess, isProjectorMode, isProjectorProblem, isPs4State, type CacheEntry, type Feedback, type GameTicket, type LedgerEntry, type LedgerOutcome, type LedgerStatus, type ProjectorAccess, type ProjectorCommand, type ProjectorMode, type ProjectorState, type ProjectorStatus, type Profile, type RateWindow, type RemoteInput, type Store } from "./store.js";

// Collections (all closed to clients by firestore.rules; Admin SDK bypasses rules):
//   profiles/{uid}          uid → Poster client_id
//   loyaltyCache/{uid}      last getMyLoyalty result, 60 s TTL
//   rateLimits/{kind:uid}   fixed-window counters
//   config/bonusRules       bonus rules (owner edits in the console; disabled by default)
//   bonusLedger/{uid_rule_period}  one entry per accrual — the idempotency journal
//   feedback/{auto}         guest reviews from /feedback
//   gameTickets/{random}    started rounds of the «Глазур» game (one bonus claim each)
export class FirestoreStore implements Store {
  constructor(private readonly db: Firestore) {}

  async getProfile(uid: string): Promise<Profile | null> {
    const s = await this.db.doc(`profiles/${uid}`).get();
    if (!s.exists) return null;
    const d = s.data()!;
    return { posterClientId: d.posterClientId, source: d.source, createdAt: (d.createdAt as Timestamp).toDate() };
  }

  async setProfile(uid: string, p: Profile): Promise<void> {
    await this.db.doc(`profiles/${uid}`).set({ ...p, createdAt: Timestamp.fromDate(p.createdAt) }, { merge: true });
  }

  async getCache<T>(uid: string): Promise<CacheEntry<T> | null> {
    const s = await this.db.doc(`loyaltyCache/${uid}`).get();
    if (!s.exists) return null;
    const d = s.data()!;
    return { data: JSON.parse(d.json) as T, storedAt: (d.storedAt as Timestamp).toDate() };
  }

  async setCache<T>(uid: string, data: T, now: Date): Promise<void> {
    await this.db.doc(`loyaltyCache/${uid}`).set({ json: JSON.stringify(data), storedAt: Timestamp.fromDate(now) });
  }

  async clearCache(uid: string): Promise<void> {
    await this.db.doc(`loyaltyCache/${uid}`).delete();
  }

  async getBonusRulesRaw(): Promise<unknown> {
    const s = await this.db.doc("config/bonusRules").get();
    return s.exists ? s.data() : null;
  }

  async claimLedger(key: string, entry: LedgerEntry): Promise<boolean> {
    const ref = this.db.doc(`bonusLedger/${key}`);
    return this.db.runTransaction(async (tx) => {
      const s = await tx.get(ref);
      const status = s.exists ? (s.get("status") as LedgerStatus) : null;
      if (!canClaim(status)) return false;
      tx.set(ref, { ...entry, createdAt: Timestamp.fromDate(entry.createdAt), status: "pending", attempts: (s.exists ? Number(s.get("attempts")) || 1 : 0) + 1 });
      return true;
    });
  }

  async finishLedger(key: string, o: LedgerOutcome): Promise<void> {
    await this.db.doc(`bonusLedger/${key}`).set({ ...o, finishedAt: Timestamp.fromDate(o.finishedAt) }, { merge: true });
  }

  async getLedger(keys: string[]): Promise<({ status: LedgerStatus; amountUah: number } | null)[]> {
    if (!keys.length) return [];
    const snaps = await this.db.getAll(...keys.map((k) => this.db.doc(`bonusLedger/${k}`)));
    return snaps.map((s) => (s.exists ? { status: s.get("status") as LedgerStatus, amountUah: Number(s.get("amountUah")) || 0 } : null));
  }

  async createGameTicket(id: string, t: GameTicket): Promise<void> {
    await this.db.doc(`gameTickets/${id}`).create({ uid: t.uid, startedAt: Timestamp.fromDate(t.startedAt), expiresAt: Timestamp.fromDate(t.expiresAt) });
  }

  async useGameTicket(id: string, uid: string, now: Date): Promise<GameTicket | null> {
    const ref = this.db.doc(`gameTickets/${id}`);
    return this.db.runTransaction(async (tx) => {
      const s = await tx.get(ref);
      if (!s.exists || s.get("uid") !== uid || s.get("usedAt")) return null;
      tx.update(ref, { usedAt: Timestamp.fromDate(now) });
      return { uid, startedAt: (s.get("startedAt") as Timestamp).toDate(), expiresAt: (s.get("expiresAt") as Timestamp).toDate() };
    });
  }

  async findUidByClientId(clientId: number): Promise<string | null> {
    const q = await this.db.collection("profiles").where("posterClientId", "==", clientId).limit(1).get();
    return q.empty ? null : q.docs[0].id;
  }

  async hitRateLimit(key: string, step: (prev: RateWindow | null) => { allowed: boolean; next: RateWindow }): Promise<boolean> {
    const ref = this.db.doc(`rateLimits/${key}`);
    return this.db.runTransaction(async (tx) => {
      const s = await tx.get(ref);
      const { allowed, next } = step(s.exists ? (s.data() as RateWindow) : null);
      tx.set(ref, next);
      return allowed;
    });
  }

  async addFeedback(f: Feedback): Promise<void> {
    await this.db.collection("feedback").add({ ...f, createdAt: Timestamp.fromDate(f.createdAt) });
  }

  async listFeedback(limit: number): Promise<(Feedback & { id: string })[]> {
    const q = await this.db.collection("feedback").orderBy("createdAt", "desc").limit(limit).get();
    return q.docs.map((d) => ({ ...(d.data() as Feedback), id: d.id, createdAt: (d.get("createdAt") as Timestamp).toDate() }));
  }

  async setFeedbackHidden(id: string, hidden: boolean): Promise<boolean> {
    const ref = this.db.collection("feedback").doc(id);
    return this.db.runTransaction(async (tx) => {
      if (!(await tx.get(ref)).exists) return false;
      tx.update(ref, { hidden });
      return true;
    });
  }

  async getProjector(): Promise<ProjectorState> {
    const s = await this.db.doc(PROJECTOR_DOC).get();
    return readProjector(s.exists ? s.data() : null);
  }

  async sendProjectorCommand(mode: ProjectorMode, now: Date): Promise<ProjectorCommand> {
    const ref = this.db.doc(PROJECTOR_DOC);
    return this.db.runTransaction(async (tx) => {
      const s = await tx.get(ref);
      const prev = s.exists ? Number(s.get("command.seq")) : 0;
      const command: ProjectorCommand = { mode, seq: (Number.isSafeInteger(prev) && prev > 0 ? prev : 0) + 1, at: now };
      tx.set(ref, { command: { ...command, at: Timestamp.fromDate(now) }, pult: {} }, { mergeFields: ["command", "pult"] });
      return command;
    });
  }

  async setProjectorAccess(access: ProjectorAccess, now: Date): Promise<void> {
    await this.db.doc(PROJECTOR_DOC).set({ access, accessAt: Timestamp.fromDate(now) }, { merge: true });
  }

  async pushRemote(input: RemoteInput, client: string, now: Date): Promise<boolean> {
    const ref = this.db.doc(PROJECTOR_DOC);
    return this.db.runTransaction(async (tx) => {
      const s = await tx.get(ref);
      const pult = pultStep(s.exists ? s.get("pult") : null, client, now.getTime(), true);
      if (!pult.allowed) return false;
      const next = appendRemote(s.exists ? s.get("remote") : null, input);
      const data = { remote: { ...next, at: Timestamp.fromDate(now) }, ...(pult.next ? { pult: pult.next } : {}) };
      tx.set(ref, data, { mergeFields: Object.keys(data) });
      return true;
    });
  }

  async resetPult(): Promise<void> {
    await this.db.doc(PROJECTOR_DOC).set({ pult: {} }, { mergeFields: ["pult"] });
  }
}

const PROJECTOR_DOC = "projector/main";

function asDate(v: unknown): Date | null {
  if (v instanceof Timestamp) return v.toDate();
  if (v instanceof Date && !Number.isNaN(v.getTime())) return v;
  return null;
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

export function readProjector(raw: unknown): ProjectorState {
  const d = asRecord(raw);
  return { status: readStatus(d?.status), command: readCommand(d?.command), access: isProjectorAccess(d?.access) ? d.access : "all", pult: readHolders(d?.pult) };
}

function readHolders(v: unknown): PultHolders {
  const out: PultHolders = {};
  for (const [id, at] of Object.entries(asRecord(v) ?? {})) if (typeof at === "number" && Number.isFinite(at)) out[id] = at;
  return out;
}

function readStatus(v: unknown): ProjectorStatus | null {
  const s = asRecord(v);
  const at = asDate(s?.at);
  if (!s || !at || !isProjectorMode(s.mode)) return null;
  const idle = Number(s.idleIn);
  return {
    mode: s.mode,
    ps4: isPs4State(s.ps4) ? s.ps4 : "unknown",
    idleIn: Number.isFinite(idle) && idle >= 0 ? Math.min(Math.round(idle), 86_400) : -1,
    at,
    ...(isProjectorProblem(s.problem) ? { problem: s.problem } : {}),
  };
}

function readCommand(v: unknown): ProjectorCommand | null {
  const c = asRecord(v);
  const at = asDate(c?.at);
  const seq = Number(c?.seq);
  if (!c || !at || !isProjectorMode(c.mode) || !Number.isSafeInteger(seq) || seq < 1) return null;
  return { mode: c.mode, seq, at };
}
