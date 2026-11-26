/**
 * Turns "what just happened" into a pose every frame. Idle life (breathing, blinking, glancing
 * about, the odd wave) runs underneath; a reaction plays on top for its own duration, and a
 * landing leaves a jelly wobble behind. Ported in spirit from the Islo creature rig.
 */
import { restPose, type Eyes, type Mouth, type Pose } from "./donut";

export type Reaction =
  | "jump"
  | "flip"
  | "bigJump"
  | "spin"
  | "squish"
  | "giggle"
  | "boop"
  | "wave"
  | "dance"
  | "dizzy"
  | "startle"
  | "happyHop"
  | "idleWave"
  | "footTap"
  | "stretch";

type Active = { kind: Reaction; start: number; dir: number };

const DURATION: Record<Reaction, number> = {
  jump: 0.6,
  flip: 0.95,
  bigJump: 1.15,
  spin: 1.0,
  squish: 0.8,
  giggle: 1.4,
  boop: 0.7,
  wave: 1.5,
  dance: 2.0,
  dizzy: 2.6,
  startle: 0.55,
  happyHop: 0.55,
  idleWave: 1.6,
  footTap: 1.3,
  stretch: 2.2,
};

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const easeInOut = (p: number) => (p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2);
const easeOut = (p: number) => 1 - Math.pow(1 - p, 3);
/** Parabolic arc: 0 at takeoff and landing, 1 at the top. */
const arc = (p: number) => 4 * p * (1 - p);

export class Rig {
  reduced = false;
  hugging = false;
  sleeping = false;
  /** Where a finger is, in -1…1 around the donut, while it is down. */
  lookTarget: { x: number; y: number } | null = null;

  private active: Active | null = null;
  private hugSince = 0;
  private sleepSince = 0;
  private lastLanding = -10;
  private landing = 0;
  private landed = false;
  private nextBlink = 1.5;
  private blinkEnd = 0;
  private look = { x: 0, y: 0 };
  private glance = { x: 0, y: 0 };
  private nextGlance = 2;
  private face: { eyes?: Eyes; mouth?: Mouth; until: number } = { until: 0 };

  /** Starts a reaction now (t in seconds); dir is -1/1 for sided ones. */
  trigger(kind: Reaction, t: number, dir = 1): void {
    this.active = { kind, start: t, dir };
    this.landed = false;
  }

  get busy(): boolean {
    return this.active !== null || this.hugging;
  }

  /** Holds an expression for a moment regardless of what the body is doing. */
  express(t: number, eyes: Eyes | undefined, mouth: Mouth | undefined, seconds: number): void {
    this.face = { eyes, mouth, until: t + seconds };
  }

  startHug(t: number): void {
    this.hugging = true;
    this.hugSince = t;
    this.active = null;
  }

  endHug(): void {
    this.hugging = false;
  }

  sleep(t: number): void {
    this.sleeping = true;
    this.sleepSince = t;
    this.active = null;
  }

  wake(): void {
    this.sleeping = false;
  }

  frame(t: number, dt: number): Pose {
    const p = restPose();

    // Breathing and a lazy sway, slower and deeper when asleep.
    const rate = this.sleeping ? 0.55 : 1;
    const breath = Math.sin((t / 3.2) * 2 * Math.PI * rate);
    p.sy = 1 + (this.sleeping ? 0.035 : 0.02) * breath;
    p.sx = 1 - (this.sleeping ? 0.02 : 0.01) * breath;
    p.lean = 1.8 * Math.sin(t * 1.1);
    p.armL += 4 * Math.sin(t * 1.6);
    p.armR += 4 * Math.sin(t * 1.6 + 1.3);

    // Blinks, sometimes a double one.
    if (t >= this.nextBlink) {
      this.blinkEnd = t + 0.13;
      this.nextBlink = t + (Math.random() < 0.2 ? 0.28 : 2 + Math.random() * 3);
    }
    p.blink = t < this.blinkEnd ? 1 - Math.abs((this.blinkEnd - t) / 0.065 - 1) : 0;

    // Eyes wander to a new spot every few seconds, and snap to a finger when there is one.
    if (t >= this.nextGlance) {
      this.glance = Math.random() < 0.4 ? { x: 0, y: 0 } : { x: (Math.random() - 0.5) * 1.6, y: (Math.random() - 0.5) * 0.8 };
      this.nextGlance = t + 1.8 + Math.random() * 2.5;
    }
    const target = this.lookTarget ?? this.glance;
    const follow = 1 - Math.exp(-dt * (this.lookTarget ? 14 : 5));
    this.look.x += (target.x - this.look.x) * follow;
    this.look.y += (target.y - this.look.y) * follow;
    p.lookX = clamp(this.look.x, -1, 1);
    p.lookY = clamp(this.look.y, -1, 1);

    if (this.sleeping) {
      const u = t - this.sleepSince;
      const settle = easeOut(clamp(u / 1.2, 0, 1));
      p.lean += 7 * settle;
      p.armL = -60;
      p.armR = -60;
      p.eyes = "closed";
      p.mouth = "o";
      p.blink = 0;
      p.lookX = 0;
      p.lookY = 0.3 * settle;
      p.blush = 0.8;
    } else if (this.hugging) {
      this.applyHug(t - this.hugSince, p);
    } else if (this.active) {
      const u = t - this.active.start;
      if (u >= DURATION[this.active.kind]) {
        this.active = null;
      } else {
        this.apply(this.active, u, t, p);
      }
    }

    // Jelly wobble after landing.
    const since = t - this.lastLanding;
    if (since < 1.6) {
      const w = this.landing * Math.exp(-3.2 * since);
      p.lean += 8 * w * Math.sin(since * 19);
      p.sy *= 1 - 0.12 * w * Math.exp(-2 * since) * Math.cos(since * 16);
      p.sx *= 1 + 0.08 * w * Math.exp(-2 * since) * Math.cos(since * 16);
    }

    if (t < this.face.until) {
      if (this.face.eyes) p.eyes = this.face.eyes;
      if (this.face.mouth) p.mouth = this.face.mouth;
    }

    if (this.reduced) this.calm(p);
    return p;
  }

  /** prefers-reduced-motion: keep the faces and gentle limb moves, drop the big body motion. */
  private calm(p: Pose): void {
    p.hop = 0;
    p.flip = 0;
    p.x = 0;
    p.turn = 1;
    p.lean *= 0.25;
    p.sx = 1 + (p.sx - 1) * 0.3;
    p.sy = 1 + (p.sy - 1) * 0.3;
    const rest = -45;
    p.armL = rest + (p.armL - rest) * 0.6;
    p.armR = rest + (p.armR - rest) * 0.6;
    p.legL *= 0.5;
    p.legR *= 0.5;
  }

  private land(t: number, strength: number): void {
    if (this.landed) return;
    this.landed = true;
    this.lastLanding = t;
    this.landing = strength;
  }

  private applyHug(u: number, p: Pose): void {
    const k = easeOut(clamp(u / 0.3, 0, 1));
    p.sy *= 1 - 0.07 * k + 0.02 * Math.sin(u * 8) * k;
    p.sx *= 1 + 0.05 * k;
    p.lean += 5 * Math.sin(u * 2.4) * k;
    p.armL = -45 + 70 * k + 8 * Math.sin(u * 5);
    p.armR = -45 + 70 * k + 8 * Math.sin(u * 5 + 1);
    p.legL = 6 * Math.sin(u * 6) * k;
    p.legR = -6 * Math.sin(u * 6) * k;
    p.eyes = "closed";
    p.mouth = "smile";
    p.blink = 0;
    p.blush = 1;
  }

  /** A hop with a crouch first: returns the 0…1 progress through the flight, or -1 while crouching. */
  private hop(u: number, crouch: number, flight: number, height: number, t: number, p: Pose, landing = 0.8): number {
    if (u < crouch) {
      const k = u / crouch;
      p.sy *= 1 - 0.14 * k;
      p.sx *= 1 + 0.09 * k;
      p.armL = p.armR = -45 - 20 * k;
      return -1;
    }
    const f = (u - crouch) / flight;
    if (f >= 1) {
      this.land(t, landing);
      return 1;
    }
    p.hop = height * arc(f);
    p.sy *= 1 + 0.1 * Math.cos(Math.PI * f);
    p.sx *= 1 - 0.05 * Math.cos(Math.PI * f);
    return f;
  }

  private apply(a: Active, u: number, t: number, p: Pose): void {
    const d = DURATION[a.kind];
    switch (a.kind) {
      case "jump":
      case "happyHop": {
        const f = this.hop(u, 0.08, 0.45, a.kind === "jump" ? 85 : 45, t, p);
        if (f >= 0 && f < 1) {
          p.armL = p.armR = -45 + 150 * Math.sin(Math.PI * f);
          p.legL = p.legR = 18 * Math.sin(Math.PI * f);
        }
        p.eyes = a.kind === "jump" ? "wide" : "happy";
        p.mouth = "open";
        break;
      }
      case "flip": {
        const f = this.hop(u, 0.1, 0.78, 130, t, p, 1);
        if (f >= 0 && f < 1) {
          p.flip = -360 * a.dir * easeInOut(f);
          p.armL = p.armR = 120;
          p.legL = p.legR = -25 * Math.sin(Math.PI * f);
        }
        p.eyes = "happy";
        p.mouth = "grin";
        break;
      }
      case "bigJump": {
        const f = this.hop(u, 0.14, 0.95, 190, t, p, 1);
        if (f >= 0 && f < 1) {
          p.sy *= 1 + 0.08 * Math.max(0, 1 - f * 3);
          p.armL = p.armR = 150 - 20 * Math.sin(f * 12);
          p.legL = 25 * Math.sin(f * 14);
          p.legR = -25 * Math.sin(f * 14);
          p.lean += 6 * Math.sin(f * 8);
        }
        p.eyes = "happy";
        p.mouth = "grin";
        break;
      }
      case "spin": {
        const f = u / d;
        p.turn = Math.cos(2 * Math.PI * 2 * easeInOut(f));
        p.x = a.dir * 70 * Math.sin(Math.PI * f);
        p.hop = 22 * Math.abs(Math.sin(2 * Math.PI * f));
        p.armL = p.armR = 5 + 15 * Math.sin(u * 20);
        p.legL = p.legR = 15 * Math.sin(Math.PI * f);
        p.eyes = "happy";
        p.mouth = "open";
        if (f > 0.92) this.land(t, 0.4);
        break;
      }
      case "squish": {
        if (u < 0.3) {
          const k = easeOut(Math.min(1, u / 0.12));
          p.sy *= 1 - 0.38 * k;
          p.sx *= 1 + 0.26 * k;
          p.armL = p.armR = -5;
          p.legL = p.legR = 35 * k;
          p.eyes = "closed";
          p.mouth = "wobble";
          p.blink = 0;
        } else {
          const f = this.hop(u - 0.3, 0, 0.45, 60, t, p, 0.9);
          if (f < 1) p.armL = p.armR = -45 + 120 * Math.sin(Math.PI * f);
          p.eyes = "wide";
          p.mouth = "o";
        }
        break;
      }
      case "giggle": {
        const fade = 1 - u / d;
        p.lean += 7 * Math.sin(u * 30) * fade;
        p.hop = 9 * Math.abs(Math.sin(u * 14)) * fade;
        p.sy *= 1 + 0.04 * Math.sin(u * 28);
        p.armL = -10 + 35 * Math.sin(u * 25);
        p.armR = -10 + 35 * Math.sin(u * 25 + 2);
        p.legL = 14 * Math.sin(u * 22);
        p.legR = -14 * Math.sin(u * 22);
        p.eyes = "happy";
        p.mouth = "grin";
        p.blush = 1;
        break;
      }
      case "boop": {
        const s = Math.exp(-7 * u) * Math.cos(u * 26);
        p.sy *= 1 - 0.16 * s;
        p.sx *= 1 + 0.1 * s;
        p.armL = p.armR = -45 + 40 * Math.exp(-5 * u);
        p.eyes = u < 0.3 ? "closed" : "happy";
        p.mouth = u < 0.3 ? "o" : "tongue";
        p.blink = 0;
        break;
      }
      case "wave":
      case "idleWave": {
        const raise = easeOut(clamp(u / 0.2, 0, 1)) * easeOut(clamp((d - u) / 0.25, 0, 1));
        const angle = -45 + raise * (145 + 30 * Math.sin(u * 13));
        if (a.dir < 0) p.armL = angle;
        else p.armR = angle;
        p.lean += -a.dir * 5 * raise;
        p.lookX = a.dir * 0.3 * raise + p.lookX * (1 - raise);
        p.eyes = a.kind === "wave" ? "happy" : p.eyes;
        p.mouth = "open";
        break;
      }
      case "dance": {
        const beat = 0.25;
        const b = Math.floor(u / beat);
        const q = (u % beat) / beat;
        const kick = Math.sin(Math.PI * q);
        const left = b % 2 === (a.dir < 0 ? 0 : 1);
        p.legL = left ? 40 * kick : -5 * kick;
        p.legR = left ? -5 * kick : 40 * kick;
        p.hop = 12 * kick;
        p.lean += (left ? 7 : -7) * kick;
        p.armL = 50 + 35 * (left ? kick : -kick);
        p.armR = 50 + 35 * (left ? -kick : kick);
        p.eyes = "happy";
        p.mouth = "open";
        if (u > d - 0.1) this.land(t, 0.4);
        break;
      }
      case "dizzy": {
        const fade = 1 - u / d;
        p.lean += 11 * Math.sin(u * 4) * fade;
        p.x = 12 * Math.sin(u * 3) * fade;
        p.armL = -30 + 25 * Math.sin(u * 5);
        p.armR = -30 + 25 * Math.sin(u * 5 + 2);
        p.legL = 8 * Math.sin(u * 4);
        p.legR = -8 * Math.sin(u * 4);
        p.eyes = "dizzy";
        p.mouth = "wobble";
        break;
      }
      case "startle": {
        const f = this.hop(u, 0, 0.35, 40, t, p, 0.6);
        if (f < 1) p.armL = p.armR = -45 + 140 * Math.sin(Math.PI * f);
        p.eyes = "wide";
        p.mouth = "o";
        break;
      }
      case "footTap": {
        const q = Math.max(0, Math.sin(u * 14));
        if (a.dir < 0) p.legL = 22 * q;
        else p.legR = 22 * q;
        p.lean += a.dir * 2 * q;
        break;
      }
      case "stretch": {
        const k = Math.sin(Math.PI * clamp(u / d, 0, 1));
        p.armL = p.armR = -45 + 175 * k;
        p.sy *= 1 + 0.08 * k;
        p.sx *= 1 - 0.04 * k;
        p.eyes = k > 0.4 ? "closed" : p.eyes;
        p.mouth = k > 0.3 ? "o" : p.mouth;
        p.blink = 0;
        break;
      }
    }
  }
}
