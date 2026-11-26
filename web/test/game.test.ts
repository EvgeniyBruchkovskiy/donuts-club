import { describe, expect, it } from "vitest";
import { GAP, Game, HIT_ANGLE, angleDist, level, norm } from "../src/game/logic";

describe("angles", () => {
  it("measures the short way round", () => {
    expect(angleDist(0.1, Math.PI * 2 - 0.1)).toBeCloseTo(0.2);
    expect(angleDist(0, Math.PI)).toBeCloseTo(Math.PI);
    expect(norm(-0.5)).toBeCloseTo(Math.PI * 2 - 0.5);
  });
});

describe("levels", () => {
  it("level 1 starts clean and later ones get harder", () => {
    expect(level(1).preset).toHaveLength(0);
    expect(level(1).wobbly).toBe(false);
    expect(level(5).preset).toHaveLength(4);
    expect(level(5).speed).toBeGreaterThan(level(1).speed);
    expect(level(4).wobbly).toBe(true);
  });

  it.each([1, 3, 7, 12, 30])("level %i is the same every time and its preset sprinkles don't touch", (n) => {
    const l = level(n);
    expect(level(n).preset).toEqual(l.preset);
    for (const [i, a] of l.preset.entries())
      for (const b of l.preset.slice(i + 1)) expect(angleDist(a, b)).toBeGreaterThan(GAP);
  });

  it("there is always room to stick every sprinkle", () => {
    for (let n = 1; n <= 40; n++) {
      const l = level(n);
      expect((l.preset.length + l.throws) * GAP).toBeLessThan(Math.PI * 2 * 0.8);
    }
  });
});

describe("game", () => {
  it("sticks sprinkles at the bottom of the donut, in the donut's frame", () => {
    const g = new Game();
    g.start(1);
    g.rot = 1;
    expect(g.land(0)).toBe("stuck");
    expect(g.stuck[0].a).toBeCloseTo(norm(HIT_ANGLE - 1));
    expect(g.score).toBe(1);
    expect(g.left).toBe(level(1).throws - 1);
  });

  it("ends the game when a sprinkle lands on another", () => {
    const g = new Game();
    g.start(1);
    g.land(0);
    g.rot += GAP / 2;
    expect(g.land(1)).toBe("hit");
    expect(g.phase).toBe("over");
    expect(g.land(2)).toBe("ignored");
  });

  it("finishes a level after the last throw and keeps the score into the next one", () => {
    const g = new Game();
    g.start(1);
    const n = g.left;
    let res = "";
    for (let i = 0; i < n; i++) {
      g.rot += 0.5;
      res = g.land(i);
    }
    expect(res).toBe("levelDone");
    expect(g.phase).toBe("levelDone");
    g.start(2);
    expect(g.score).toBe(n);
    expect(g.stuck).toHaveLength(1);
    g.start(1);
    expect(g.score).toBe(0);
  });

  it("wobbly levels turn back", () => {
    const g = new Game();
    g.start(5);
    const signs = new Set<number>();
    for (let i = 0; i < 600; i++) {
      g.tick(1 / 60, () => 0);
      signs.add(Math.sign(g.velocity()));
    }
    expect(signs).toEqual(new Set([1, -1]));
  });
});

describe("bonus view", async () => {
  const { viewOf } = await import("../src/game/bonusView");
  const b = { enabled: true, amountUah: 5, level: 3, claimedToday: false, monthLeftUah: 50, member: true, recentVisit: true, visitDays: 30 };
  it("tells what the start screen should say", () => {
    expect(viewOf(b)).toEqual({ kind: "ready", amountUah: 5, level: 3 });
    expect(viewOf({ ...b, claimedToday: true })).toEqual({ kind: "doneToday" });
    expect(viewOf({ ...b, monthLeftUah: 4 })).toEqual({ kind: "capped" });
    expect(viewOf({ ...b, enabled: false })).toEqual({ kind: "off" });
    expect(viewOf({ ...b, member: false, recentVisit: false })).toEqual({ kind: "notMember" });
    expect(viewOf({ ...b, recentVisit: false })).toEqual({ kind: "noVisit", visitDays: 30 });
  });
});
