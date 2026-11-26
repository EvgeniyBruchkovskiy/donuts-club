import { randomBytes } from "node:crypto";
import { MSG, UserError } from "../errors.js";
import { enforceRate, isReturned, kyivYmd, resolveClient, type Deps } from "../loyalty.js";
import type { PosterClientRecord } from "../poster/types.js";
import { awardOnce } from "./award.js";
import { ledgerKey, MAX_AMOUNT_UAH } from "./rules.js";

/**
 * Bonus for the «Глазур» game (/game). Lives next to the other rules in `config/bonusRules`:
 *   game: { enabled: true, amountUah: 5, monthlyCapUah: 50, level: 3, visitDays: 30 }
 * — clear `level` levels in one round → `amountUah`, at most once per Kyiv day and at most
 * `monthlyCapUah` per calendar month per person, and only for someone who bought something
 * in the café within the last `visitDays` days (0 = no such condition; default 30), so the
 * game rewards regulars rather than whoever has time to play. Anything invalid means "disabled".
 *
 * The game runs in the browser, so its result can't be trusted. What holds it back:
 *   - only a signed-in phone (SMS-verified) can claim, and the ledger key is uid + day;
 *   - a claim needs a ticket the server issued when the round started, usable once,
 *     and not sooner than MIN_SECONDS_PER_LEVEL × level after it was issued;
 *   - the monthly cap bounds the worst case per phone;
 *   - without a recent purchase there is nothing to earn at all.
 */
export interface GameRule {
  enabled: boolean;
  amountUah: number;
  monthlyCapUah: number;
  level: number;
  visitDays: number;
}

export const GAME_OFF: GameRule = { enabled: false, amountUah: 0, monthlyCapUah: 0, level: 3, visitDays: 30 };
/** Clearing a level needs 7+ throws and a level-done screen; nobody honest does it in under 4 s. */
export const MIN_SECONDS_PER_LEVEL = 4;
/** A round older than this can't be claimed (closes long-lived tickets). */
export const TICKET_TTL_MS = 3 * 3_600_000;
const MAX_LEVEL = 12;

const isInt = (v: unknown, min: number, max: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;

export function parseGameRule(raw: unknown): { rule: GameRule; problem?: string } {
  const g = ((raw ?? {}) as Record<string, unknown>).game as Record<string, unknown> | undefined;
  if (!g || g.enabled !== true) return { rule: GAME_OFF };
  const level = g.level ?? 3;
  const visitDays = g.visitDays ?? 30;
  if (!isInt(g.amountUah, 1, MAX_AMOUNT_UAH)) return { rule: GAME_OFF, problem: `game.amountUah must be an integer 1..${MAX_AMOUNT_UAH}` };
  if (!isInt(g.monthlyCapUah, g.amountUah, MAX_AMOUNT_UAH)) return { rule: GAME_OFF, problem: `game.monthlyCapUah must be an integer amountUah..${MAX_AMOUNT_UAH}` };
  if (!isInt(level, 1, MAX_LEVEL)) return { rule: GAME_OFF, problem: `game.level must be an integer 1..${MAX_LEVEL}` };
  if (!isInt(visitDays, 0, 365)) return { rule: GAME_OFF, problem: "game.visitDays must be an integer 0..365" };
  return { rule: { enabled: true, amountUah: g.amountUah, monthlyCapUah: g.monthlyCapUah, level, visitDays } };
}

/** "2026-11-26" (Kyiv) — the ledger period of a game bonus. */
export function kyivDay(d: Date): string {
  const s = kyivYmd(d);
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
}

/** Every day of `day`'s month up to and including `day`. */
export function monthDaysUpTo(day: string): string[] {
  const n = Number(day.slice(8, 10));
  return Array.from({ length: n }, (_, i) => `${day.slice(0, 8)}${String(i + 1).padStart(2, "0")}`);
}

/** Anything but a definite failure counts towards the limits (a pending/uncertain one may be credited). */
const counts = (e: { status: string } | null) => e !== null && e.status !== "failed";

export interface GameBonusState {
  enabled: boolean;
  amountUah: number;
  level: number;
  claimedToday: boolean;
  /** How much more this month allows (0 when the cap is reached). */
  monthLeftUah: number;
  /** In the club (has a Poster client). */
  member: boolean;
  /** Bought something within the rule's `visitDays`. */
  recentVisit: boolean;
  visitDays: number;
}

/** A closed, not returned check of this client within the last `days` days. */
export async function hasRecentVisit(client: PosterClientRecord, days: number, now: Date, deps: Deps): Promise<boolean> {
  if (days === 0) return true;
  const fromMs = now.getTime() - days * 86_400_000;
  const tx = await deps.poster.getClientTransactions(Number(client.client_id), kyivYmd(new Date(fromMs)), kyivYmd(now));
  return tx.some((t) => t.client_id === client.client_id && t.status === "2" && !isReturned(t) && Number(t.date_close) >= fromMs);
}

async function bonusState(uid: string, digits: string, rule: GameRule, now: Date, deps: Deps): Promise<GameBonusState> {
  const base = { level: rule.level, visitDays: rule.visitDays };
  if (!rule.enabled) return { ...base, enabled: false, amountUah: 0, claimedToday: false, monthLeftUah: 0, member: false, recentVisit: false };
  const today = kyivDay(now);
  const days = monthDaysUpTo(today);
  const entries = await deps.store.getLedger(days.map((d) => ledgerKey(uid, "game", d)));
  const used = entries.reduce((sum, e) => sum + (counts(e) ? e!.amountUah : 0), 0);
  const claimedToday = counts(entries[entries.length - 1]);
  const monthLeftUah = Math.max(0, rule.monthlyCapUah - used);
  // Poster is asked only when the limits still leave something to earn.
  let member = false;
  let recentVisit = false;
  if (!claimedToday && monthLeftUah >= rule.amountUah) {
    const { client } = await resolveClient(uid, digits, deps);
    member = Boolean(client);
    recentVisit = client ? await hasRecentVisit(client, rule.visitDays, now, deps) : false;
  }
  return { ...base, enabled: true, amountUah: rule.amountUah, claimedToday, monthLeftUah, member, recentVisit };
}

async function loadRule(deps: Deps): Promise<GameRule> {
  const { rule, problem } = parseGameRule(await deps.store.getBonusRulesRaw());
  if (problem) deps.log("error", "invalid config/bonusRules.game — rule disabled", { problem });
  return rule;
}

/**
 * «Грати»: what the player can earn today, plus a ticket for this round (unless `peek` —
 * the start screen only wants to know the state). No ticket when nothing can be earned.
 */
export async function gameStart(uid: string, digits: string, data: unknown, deps: Deps): Promise<{ ticket: string | null; bonus: GameBonusState }> {
  const now = deps.now();
  await enforceRate(deps.store, uid, "game", now);
  const peek = (data as { peek?: unknown } | null)?.peek === true;
  const bonus = await bonusState(uid, digits, await loadRule(deps), now, deps);
  const earnable = bonus.enabled && !bonus.claimedToday && bonus.monthLeftUah >= bonus.amountUah && bonus.member && bonus.recentVisit;
  if (peek || !earnable) return { ticket: null, bonus };
  const ticket = randomBytes(16).toString("hex");
  await deps.store.createGameTicket(ticket, { uid, startedAt: now, expiresAt: new Date(now.getTime() + TICKET_TTL_MS) });
  return { ticket, bonus };
}

export type GameClaimStatus = "awarded" | "already" | "capped" | "notMember" | "noVisit" | "pending";

/** The round reached the rule's level: credit the bonus if today's and this month's limits allow. */
export async function gameClaim(uid: string, digits: string, data: unknown, deps: Deps): Promise<{ status: GameClaimStatus; amountUah: number; balanceUah?: number }> {
  const now = deps.now();
  await enforceRate(deps.store, uid, "game", now);
  const d = (data ?? {}) as { ticket?: unknown; level?: unknown };
  if (typeof d.ticket !== "string" || !/^[0-9a-f]{32}$/.test(d.ticket) || !isInt(d.level, 1, 1000)) throw new UserError("invalid-argument", MSG.badTicket);

  const rule = await loadRule(deps);
  if (!rule.enabled) throw new UserError("failed-precondition", MSG.gameOff);
  if (d.level < rule.level) throw new UserError("invalid-argument", MSG.badTicket);

  const state = await bonusState(uid, digits, rule, now, deps);
  if (state.claimedToday) return { status: "already", amountUah: rule.amountUah };
  if (state.monthLeftUah < rule.amountUah) return { status: "capped", amountUah: rule.amountUah };

  // Checked before the ticket is spent, so someone who joins the club now can still claim this round.
  const { client } = await resolveClient(uid, digits, deps);
  if (!client) return { status: "notMember", amountUah: rule.amountUah };
  if (!state.recentVisit) return { status: "noVisit", amountUah: rule.amountUah };

  const ticket = await deps.store.useGameTicket(d.ticket, uid, now);
  if (!ticket) throw new UserError("failed-precondition", MSG.badTicket);
  const elapsed = now.getTime() - ticket.startedAt.getTime();
  if (elapsed > TICKET_TTL_MS) throw new UserError("failed-precondition", MSG.badTicket);
  if (elapsed < MIN_SECONDS_PER_LEVEL * rule.level * 1000) {
    deps.log("warn", "game claim too fast — refused", { uid, elapsedMs: elapsed, level: d.level });
    throw new UserError("failed-precondition", MSG.badTicket);
  }

  const clientId = Number(client.client_id);
  const res = await awardOnce({ uid, clientId, rule: "game", period: kyivDay(now), amountUah: rule.amountUah }, deps);
  if (res === "already") return { status: "already", amountUah: rule.amountUah };
  if (res === "failed") throw new UserError("unavailable", MSG.posterDown);
  await deps.store.clearCache(uid); // the cabinet shows the new balance right away
  if (res === "uncertain") return { status: "pending", amountUah: rule.amountUah };
  const fresh = await deps.poster.getClient(clientId).catch(() => null);
  return { status: "awarded", amountUah: rule.amountUah, ...(fresh ? { balanceUah: Number(fresh.bonus) / 100 } : {}) };
}
