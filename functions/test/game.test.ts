import { describe, expect, it } from "vitest";
import { GAME_OFF, gameClaim, gameStart, kyivDay, MIN_SECONDS_PER_LEVEL, monthDaysUpTo, parseGameRule, TICKET_TTL_MS } from "../src/bonus/game.js";
import { PosterError } from "../src/poster/client.js";
import { client, makeDeps, tx } from "./fakes.js";

const UID = "uid-1";
const PHONE = "380991234567";
const RULE = { game: { enabled: true, amountUah: 5, monthlyCapUah: 50, level: 3 } };
// 12:00 Kyiv on 26 Nov 2026
const NOON = new Date("2026-11-26T10:00:00Z");
const DAY = 86_400_000;
const LONG_ENOUGH = MIN_SECONDS_PER_LEVEL * 3 * 1000 + 1000;

function setup(now = NOON) {
  const t = makeDeps(now);
  t.store.rulesRaw = RULE;
  t.poster.clients = [client()];
  t.store.profiles.set(UID, { posterClientId: 7, source: "linked", createdAt: now });
  t.poster.transactions = [tx("1", now.getTime() - 2 * DAY)];
  return t;
}

/** Starts a round, lets `ms` pass, then claims it at level 3. */
async function play(t: ReturnType<typeof setup>, ms = LONG_ENOUGH) {
  const { ticket } = await gameStart(UID, PHONE, {}, t.deps);
  t.clock.now = new Date(t.clock.now.getTime() + ms);
  return gameClaim(UID, PHONE, { ticket, level: 3 }, t.deps);
}

describe("parseGameRule", () => {
  it("is off when missing, not enabled or invalid", () => {
    expect(parseGameRule(null).rule).toEqual(GAME_OFF);
    expect(parseGameRule({ game: { enabled: "true", amountUah: 5, monthlyCapUah: 50 } }).rule.enabled).toBe(false);
    for (const bad of [
      { amountUah: 0, monthlyCapUah: 50 },
      { amountUah: 5.5, monthlyCapUah: 50 },
      { amountUah: 5, monthlyCapUah: 4 },
      { amountUah: 5, monthlyCapUah: 50, level: 0 },
      { amountUah: 5, monthlyCapUah: 5000 },
      { amountUah: 5, monthlyCapUah: 50, visitDays: -1 },
    ]) {
      const { rule, problem } = parseGameRule({ game: { enabled: true, ...bad } });
      expect(rule.enabled).toBe(false);
      expect(problem).toBeTruthy();
    }
  });
  it("reads a valid rule and defaults the level to 3", () => {
    expect(parseGameRule(RULE).rule).toEqual({ enabled: true, amountUah: 5, monthlyCapUah: 50, level: 3, visitDays: 30 });
    expect(parseGameRule({ game: { enabled: true, amountUah: 5, monthlyCapUah: 50 } }).rule.level).toBe(3);
  });
});

describe("days", () => {
  it("uses the Kyiv calendar day", () => {
    expect(kyivDay(new Date("2026-11-26T21:59:00Z"))).toBe("2026-11-26");
    expect(kyivDay(new Date("2026-11-26T22:01:00Z"))).toBe("2026-11-27"); // past midnight in Kyiv
  });
  it("lists the month up to today", () => {
    expect(monthDaysUpTo("2026-11-03")).toEqual(["2026-11-01", "2026-11-02", "2026-11-03"]);
  });
});

describe("gameStart", () => {
  it("reports what can be earned and issues a ticket", async () => {
    const t = setup();
    const res = await gameStart(UID, PHONE, {}, t.deps);
    expect(res.bonus).toEqual({ enabled: true, amountUah: 5, level: 3, claimedToday: false, monthLeftUah: 50, member: true, recentVisit: true, visitDays: 30 });
    expect(res.ticket).toMatch(/^[0-9a-f]{32}$/);
    expect(t.store.tickets.get(res.ticket!)).toMatchObject({ uid: UID, startedAt: NOON });
  });
  it("issues no ticket for a peek or when the rule is off", async () => {
    const t = setup();
    expect((await gameStart(UID, PHONE, { peek: true }, t.deps)).ticket).toBeNull();
    t.store.rulesRaw = null;
    const off = await gameStart(UID, PHONE, {}, t.deps);
    expect(off).toEqual({ ticket: null, bonus: expect.objectContaining({ enabled: false }) });
    expect(t.store.tickets.size).toBe(0);
  });
});

describe("gameClaim", () => {
  it("credits the bonus once and shows it in the cabinet right away", async () => {
    const t = setup();
    t.store.cache.set(UID, { data: {}, storedAt: NOON });
    const res = await play(t);
    expect(res).toEqual({ status: "awarded", amountUah: 5, balanceUah: 58.2 });
    expect(t.poster.bonusChanges).toEqual([{ clientId: 7, amountUah: 5 }]);
    expect(t.store.ledger.get(`${UID}_game_2026-11-26`)).toMatchObject({ status: "done", amountUah: 5 });
    expect(t.store.cache.has(UID)).toBe(false);
  });

  it("allows one bonus per Kyiv day, then again the next day", async () => {
    const t = setup();
    expect((await play(t)).status).toBe("awarded");
    // a second round the same day gets no ticket and can't claim
    const again = await gameStart(UID, PHONE, {}, t.deps);
    expect(again).toEqual({ ticket: null, bonus: expect.objectContaining({ claimedToday: true, monthLeftUah: 45 }) });
    t.clock.now = new Date(t.clock.now.getTime() + LONG_ENOUGH);
    expect(await gameClaim(UID, PHONE, { ticket: "a".repeat(32), level: 3 }, t.deps)).toEqual({ status: "already", amountUah: 5 });
    // tomorrow
    t.clock.now = new Date("2026-11-27T08:00:00Z");
    expect((await play(t)).status).toBe("awarded");
    expect(t.poster.bonusChanges).toHaveLength(2);
  });

  it("stops at the monthly cap and starts over next month", async () => {
    const t = setup();
    for (let d = 1; d <= 10; d++) t.store.ledger.set(`${UID}_game_2026-11-${String(d).padStart(2, "0")}`, { uid: UID, clientId: 7, rule: "game", period: "", amountUah: 5, createdAt: NOON, status: "done", attempts: 1 });
    expect((await gameStart(UID, PHONE, {}, t.deps)).bonus.monthLeftUah).toBe(0);
    expect(await gameClaim(UID, PHONE, { ticket: "b".repeat(32), level: 3 }, t.deps)).toEqual({ status: "capped", amountUah: 5 });
    t.clock.now = new Date("2026-12-01T08:00:00Z");
    expect((await play(t)).status).toBe("awarded");
  });

  it("does not count a failed accrual towards the limits", async () => {
    const t = setup();
    t.poster.failBonusWith = new PosterError("no", 30, "clients.changeClientBonus");
    await expect(play(t)).rejects.toMatchObject({ code: "unavailable" });
    t.poster.failBonusWith = undefined;
    expect((await play(t)).status).toBe("awarded");
  });

  it("refuses a round finished faster than humanly possible", async () => {
    const t = setup();
    await expect(play(t, MIN_SECONDS_PER_LEVEL * 3 * 1000 - 500)).rejects.toMatchObject({ code: "failed-precondition" });
    expect(t.poster.bonusChanges).toHaveLength(0);
    expect(t.logs.some((l) => l.message.includes("too fast"))).toBe(true);
  });

  it("refuses unknown, reused, foreign and stale tickets", async () => {
    const t = setup();
    await expect(gameClaim(UID, PHONE, { ticket: "c".repeat(32), level: 3 }, t.deps)).rejects.toMatchObject({ code: "failed-precondition" });

    const { ticket } = await gameStart("someone-else", PHONE, {}, t.deps);
    t.clock.now = new Date(NOON.getTime() + LONG_ENOUGH);
    await expect(gameClaim(UID, PHONE, { ticket, level: 3 }, t.deps)).rejects.toMatchObject({ code: "failed-precondition" });

    t.clock.now = NOON;
    const stale = (await gameStart(UID, PHONE, {}, t.deps)).ticket;
    t.clock.now = new Date(NOON.getTime() + TICKET_TTL_MS + 1000);
    await expect(gameClaim(UID, PHONE, { ticket: stale, level: 3 }, t.deps)).rejects.toMatchObject({ code: "failed-precondition" });
    // the stale ticket is spent too
    await expect(gameClaim(UID, PHONE, { ticket: stale, level: 3 }, t.deps)).rejects.toMatchObject({ code: "failed-precondition" });
    expect(t.poster.bonusChanges).toHaveLength(0);
  });

  it("validates input and the level reached", async () => {
    const t = setup();
    const { ticket } = await gameStart(UID, PHONE, {}, t.deps);
    t.clock.now = new Date(NOON.getTime() + LONG_ENOUGH);
    for (const bad of [null, {}, { ticket: "x", level: 3 }, { ticket, level: "3" }, { ticket, level: 2 }]) {
      await expect(gameClaim(UID, PHONE, bad, t.deps)).rejects.toMatchObject({ code: "invalid-argument" });
    }
    expect((await gameClaim(UID, PHONE, { ticket, level: 4 }, t.deps)).status).toBe("awarded");
  });

  it("gives nothing without a purchase in the last 30 days", async () => {
    const t = setup();
    for (const txs of [
      [],
      [tx("1", NOON.getTime() - 31 * DAY)], // too long ago
      [tx("1", NOON.getTime() - 2 * DAY, { print_fiscal: "2" })], // returned
      [tx("1", NOON.getTime() - 2 * DAY, { status: "1" })], // still open
    ]) {
      t.poster.transactions = txs;
      const start = await gameStart(UID, PHONE, {}, t.deps);
      expect(start).toEqual({ ticket: null, bonus: expect.objectContaining({ member: true, recentVisit: false }) });
      expect(await gameClaim(UID, PHONE, { ticket: "d".repeat(32), level: 3 }, t.deps)).toEqual({ status: "noVisit", amountUah: 5 });
    }
    expect(t.poster.bonusChanges).toHaveLength(0);
  });

  it("keeps the round claimable after a purchase, and visitDays 0 drops the condition", async () => {
    const t = setup();
    t.poster.transactions = [];
    t.store.rulesRaw = { game: { ...RULE.game, visitDays: 0 } };
    expect((await play(t)).status).toBe("awarded");
  });

  it("gives a guest who isn't in the club no ticket, and refuses a claim", async () => {
    const t = setup();
    t.poster.clients = [];
    t.store.profiles.clear();
    expect(await gameStart(UID, PHONE, {}, t.deps)).toEqual({ ticket: null, bonus: expect.objectContaining({ member: false, recentVisit: false }) });
    expect(await gameClaim(UID, PHONE, { ticket: "e".repeat(32), level: 3 }, t.deps)).toEqual({ status: "notMember", amountUah: 5 });
  });

  it("is refused when the rule is off", async () => {
    const t = setup();
    const { ticket } = await gameStart(UID, PHONE, {}, t.deps);
    t.store.rulesRaw = { game: { enabled: false } };
    await expect(gameClaim(UID, PHONE, { ticket, level: 3 }, t.deps)).rejects.toMatchObject({ code: "failed-precondition" });
  });
});
