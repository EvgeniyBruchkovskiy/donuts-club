// Rules of «Глазур»: pure state, no DOM, so it can be tested and drawn by anything.
import { DONUTS, type Recipe } from "./donuts";

export { DONUTS };

const TAU = Math.PI * 2;

export interface Level {
  /** 1-based level number. */
  n: number;
  donut: Recipe;
  /** Sprinkles the player has to stick to finish the level. */
  throws: number;
  /** Sprinkles already on the donut when the level starts (local angles). */
  preset: number[];
  /** Base spin, radians per second. */
  speed: number;
  /** From this level on the donut speeds up, slows down and turns back. */
  wobbly: boolean;
}

/** Two sprinkles closer than this (radians, measured on the donut) collide. */
export const GAP = 0.24;

/** Small seeded PRNG so a level looks the same each time it is played. */
function prng(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
}

export function level(n: number): Level {
  const r = prng(n * 7919);
  const presetCount = Math.min(n - 1, 6);
  const preset: number[] = [];
  while (preset.length < presetCount) {
    const a = r() * TAU;
    if (preset.every((p) => angleDist(p, a) > GAP * 2.2)) preset.push(a);
  }
  return {
    n,
    donut: DONUTS[(n - 1) % DONUTS.length],
    throws: Math.min(6 + n, 14),
    preset,
    speed: Math.min(1.5 + n * 0.17, 3.6),
    wobbly: n >= 4,
  };
}

/** Shortest distance between two angles, 0…π. */
export function angleDist(a: number, b: number): number {
  const d = Math.abs(norm(a) - norm(b));
  return Math.min(d, TAU - d);
}

export function norm(a: number): number {
  return ((a % TAU) + TAU) % TAU;
}

/** Sprinkles fly up from below, so they land at the bottom of the donut (screen angle π/2). */
export const HIT_ANGLE = Math.PI / 2;

export type Phase = "ready" | "playing" | "levelDone" | "over";

export class Game {
  lvl: Level = level(1);
  /** Sprinkles on the donut, as angles in the donut's own frame. */
  stuck: { a: number; color: number; preset: boolean }[] = [];
  /** Donut rotation, radians. */
  rot = 0;
  left = this.lvl.throws;
  score = 0;
  phase: Phase = "ready";
  private t = 0;
  private dir = 1;
  private nextFlip = 0;

  start(n = 1): void {
    if (n === 1) this.score = 0;
    this.lvl = level(n);
    this.stuck = this.lvl.preset.map((a, i) => ({ a, color: i, preset: true }));
    this.left = this.lvl.throws;
    this.rot = 0;
    this.t = 0;
    this.dir = 1;
    this.nextFlip = 2.5;
    this.phase = "playing";
  }

  /** Current angular velocity, radians per second (sign = direction). */
  velocity(): number {
    const { speed, wobbly } = this.lvl;
    if (!wobbly) return speed;
    return this.dir * speed * (0.75 + 0.45 * Math.sin(this.t * 1.7));
  }

  tick(dt: number, random: () => number = Math.random): void {
    if (this.phase !== "playing") return;
    this.t += dt;
    if (this.lvl.wobbly && this.t >= this.nextFlip) {
      this.dir = -this.dir;
      this.nextFlip = this.t + 1.6 + random() * 2.2;
    }
    this.rot = norm(this.rot + this.velocity() * dt);
  }

  /** The sprinkle reached the donut. Returns whether it stuck. */
  land(color: number): "stuck" | "hit" | "levelDone" | "ignored" {
    if (this.phase !== "playing" || this.left <= 0) return "ignored";
    const a = norm(HIT_ANGLE - this.rot);
    if (this.stuck.some((s) => angleDist(s.a, a) < GAP)) {
      this.phase = "over";
      return "hit";
    }
    this.stuck.push({ a, color, preset: false });
    this.left--;
    this.score++;
    if (this.left === 0) {
      this.phase = "levelDone";
      return "levelDone";
    }
    return "stuck";
  }
}
