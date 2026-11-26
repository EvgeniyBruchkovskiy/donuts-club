import "../styles/kids.css";
import { initAnalytics, track } from "../lib/analytics";
import { isMuted, play, setMuted, startPurr, stopPurr, unlockAudio } from "./audio";
import { Donut, Particles, restPose, type Part, type Pose } from "./donut";
import { Rig } from "./rig";

initAnalytics();

const stage = document.getElementById("kidsStage")!;
const hint = document.getElementById("kidsHint")!;
const soundBtn = document.getElementById("kidsSound") as HTMLButtonElement;

const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
const donut = new Donut(stage);
const rig = new Rig();
const fx = new Particles(donut.fxLayer, () => rig.reduced);
rig.reduced = motionQuery.matches;
motionQuery.addEventListener("change", () => (rig.reduced = motionQuery.matches));

const now = () => performance.now() / 1000;
let pose: Pose = restPose();

/* ---------- analytics: one event per kind of gesture, plus a summary when the page goes away ---------- */

type Gesture = "tap" | "head" | "belly" | "arm" | "leg" | "double_tap" | "hold" | "swipe_up" | "swipe_down" | "swipe_side" | "circle" | "background" | "wake";
const counts = new Map<Gesture, number>();
const openedAt = Date.now();
let reported = 0;

function count(g: Gesture): void {
  const n = (counts.get(g) ?? 0) + 1;
  counts.set(g, n);
  if (n === 1) track("kids_tap", { gesture: g, kinds_so_far: counts.size });
}

/** Running totals, sent each time the page is put away after more play. */
function sendSummary(): void {
  let total = 0;
  counts.forEach((n) => (total += n));
  if (total === reported) return;
  reported = total;
  track("kids_session", { taps: total, kinds: counts.size, seconds: Math.round((Date.now() - openedAt) / 1000) });
}
document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && sendSummary());
window.addEventListener("pagehide", sendSummary);

/* ---------- sound toggle ---------- */

function renderSound(): void {
  soundBtn.setAttribute("aria-pressed", String(!isMuted()));
  soundBtn.setAttribute("aria-label", isMuted() ? "Увімкнути звук" : "Вимкнути звук");
  soundBtn.classList.toggle("is-muted", isMuted());
}
renderSound();
soundBtn.addEventListener("pointerdown", (e) => e.stopPropagation());
soundBtn.addEventListener("click", () => {
  unlockAudio();
  setMuted(!isMuted());
  renderSound();
  if (!isMuted()) play("bloop");
});

/* ---------- reactions ---------- */

/** Where the top of the head is right now, in stage units. */
const headTop = () => ({ x: pose.x, y: -118 - pose.hop });

function vibrate(ms: number): void {
  try {
    navigator.vibrate?.(ms);
  } catch {
    /* not supported */
  }
}

let lastAction = now();
let nextIdle = now() + 4;

function react(kind: Gesture, part?: Part, at?: { x: number; y: number }, dir = 1): void {
  const t = now();
  lastAction = t;
  nextIdle = t + 5 + Math.random() * 3;
  count(kind);
  switch (kind) {
    case "head":
      rig.trigger("boop", t);
      play("bloop");
      fx.burst("sprinkle", headTop().x, headTop().y + 20, 7, 240);
      vibrate(15);
      break;
    case "belly":
      rig.trigger("giggle", t);
      play("giggle");
      for (let i = 0; i < 3; i++) setTimeout(() => fx.spawn("heart", pose.x + (Math.random() - 0.5) * 160, -40 - pose.hop, { vx: (Math.random() - 0.5) * 60, vy: -90, life: 1.3 }), i * 140);
      vibrate(20);
      break;
    case "arm": {
      const side = part === "armL" ? -1 : 1;
      rig.trigger("wave", t, side);
      play("hi");
      fx.spawn("star", pose.x + side * 190, -60 - pose.hop, { vy: -70, life: 1.1 });
      break;
    }
    case "leg": {
      const side = part === "legL" ? -1 : 1;
      rig.trigger("dance", t, side);
      play("tune");
      for (let i = 0; i < 5; i++) setTimeout(() => fx.spawn("note", pose.x + (Math.random() - 0.5) * 260, 40 - pose.hop, { vx: (Math.random() - 0.5) * 40, vy: -110, life: 1.4 }), i * 320);
      break;
    }
    case "tap":
      rig.trigger("jump", t);
      play("boing");
      vibrate(15);
      break;
    case "double_tap":
      rig.trigger("flip", t, dir);
      play("wee");
      setTimeout(() => fx.burst("star", pose.x, 120, 5, 200), 900);
      vibrate(25);
      break;
    case "swipe_up":
      rig.trigger("bigJump", t);
      play("whee");
      setTimeout(() => fx.burst("sprinkle", pose.x, -40 - pose.hop, 10, 260), 450);
      break;
    case "swipe_down":
      rig.trigger("squish", t);
      play("squeak");
      play("boing", 0.28);
      vibrate(30);
      break;
    case "swipe_side":
      rig.trigger("spin", t, dir);
      play("whoosh");
      play("wee", 0.15);
      break;
    case "circle":
      rig.trigger("dizzy", t);
      play("dizzy");
      for (let i = 0; i < 6; i++) setTimeout(() => fx.spawn("star", headTop().x + 70 * Math.cos(i * 1.05), headTop().y - 10 + 20 * Math.sin(i * 1.05), { vy: -20, life: 1 }), i * 180);
      break;
    case "background":
      if (at) {
        fx.spawn("bubble", at.x, at.y, { vy: -40, life: 0.7, size: 1.4 });
        rig.lookTarget = { x: Math.max(-1, Math.min(1, at.x / 200)), y: Math.max(-1, Math.min(1, (at.y + 20) / 200)) };
        setTimeout(() => !pointer && (rig.lookTarget = null), 900);
      }
      rig.express(t, "wide", "o", 0.5);
      play("pop");
      break;
    case "wake":
      rig.wake();
      rig.trigger("startle", t);
      play("oh");
      vibrate(15);
      break;
    case "hold":
      break;
  }
}

/* ---------- gestures ---------- */

type Press = {
  id: number;
  x0: number;
  y0: number;
  t0: number;
  part: Part | null;
  travel: number;
  holdTimer: number;
  hugging: boolean;
  lastAngle: number | null;
  angle: number;
  loops: number;
  consumed: boolean;
};

let pointer: Press | null = null;
let lastTap = { t: -10, x: 0, y: 0 };
let heartTimer = 0;
let started = false;

function startHug(): void {
  if (!pointer) return;
  pointer.hugging = true;
  rig.startHug(now());
  count("hold");
  startPurr();
  vibrate(20);
  const emit = () => {
    fx.spawn("heart", pose.x + (Math.random() - 0.5) * 200, -90, { vx: (Math.random() - 0.5) * 50, vy: -80, life: 1.5, size: 0.8 + Math.random() * 0.6 });
  };
  emit();
  heartTimer = window.setInterval(emit, 320);
}

function endHug(): void {
  clearInterval(heartTimer);
  stopPurr();
  rig.endHug();
  rig.trigger("happyHop", now());
  play("hi");
}

stage.addEventListener("pointerdown", (e) => {
  if (pointer) return; // one finger at a time; extra fingers are ignored
  unlockAudio();
  if (!started) {
    started = true;
    hint.classList.add("is-gone");
  }
  try {
    stage.setPointerCapture(e.pointerId);
  } catch {
    /* pointer already gone */
  }
  const part = donut.partAt(e.target, e.clientX, e.clientY);
  pointer = { id: e.pointerId, x0: e.clientX, y0: e.clientY, t0: now(), part, travel: 0, holdTimer: 0, hugging: false, lastAngle: null, angle: 0, loops: 0, consumed: false };
  if (rig.sleeping) {
    pointer.consumed = true;
    react("wake");
    return;
  }
  if (part) pointer.holdTimer = window.setTimeout(() => pointer && pointer.travel < 14 && startHug(), 450);
});

stage.addEventListener("pointermove", (e) => {
  const p = pointer;
  if (!p || e.pointerId !== p.id) return;
  p.travel = Math.max(p.travel, Math.hypot(e.clientX - p.x0, e.clientY - p.y0));
  if (p.travel > 14) clearTimeout(p.holdTimer);

  // Eyes follow the finger.
  const c = donut.centerOnScreen();
  const r = 220 / donut.scale();
  rig.lookTarget = { x: Math.max(-1, Math.min(1, (e.clientX - c.x) / r)), y: Math.max(-1, Math.min(1, (e.clientY - c.y) / r)) };

  // Going round the donut: every full loop is a spin; two or more make it dizzy on release.
  if (p.hugging || p.consumed) return;
  const dist = Math.hypot(e.clientX - c.x, e.clientY - c.y);
  if (dist < 40 / donut.scale()) {
    p.lastAngle = null;
    return;
  }
  const a = Math.atan2(e.clientY - c.y, e.clientX - c.x);
  if (p.lastAngle !== null) {
    let d = a - p.lastAngle;
    if (d > Math.PI) d -= 2 * Math.PI;
    else if (d < -Math.PI) d += 2 * Math.PI;
    p.angle += d;
    if (Math.abs(p.angle) >= Math.PI * 1.75) {
      const dir = p.angle > 0 ? 1 : -1;
      p.angle -= 2 * Math.PI * dir;
      p.loops++;
      rig.trigger("spin", now(), dir);
      play("whoosh");
    }
  }
  p.lastAngle = a;
});

function release(e: PointerEvent, cancelled: boolean): void {
  const p = pointer;
  if (!p || e.pointerId !== p.id) return;
  pointer = null;
  clearTimeout(p.holdTimer);
  setTimeout(() => !pointer && (rig.lookTarget = null), 600);
  if (p.hugging) {
    endHug();
    return;
  }
  if (p.consumed || cancelled) return;
  const t = now();
  const dx = e.clientX - p.x0;
  const dy = e.clientY - p.y0;
  const dur = t - p.t0;
  const dist = Math.hypot(dx, dy);

  if (p.loops >= 2) return react("circle");
  if (p.loops === 1) return count("swipe_side");
  if (dist > 50 && dur < 0.7) {
    if (Math.abs(dy) > Math.abs(dx) * 1.1) return react(dy < 0 ? "swipe_up" : "swipe_down");
    return react("swipe_side", undefined, undefined, dx > 0 ? 1 : -1);
  }
  if (p.travel > 20 || dur > 0.6) return;

  const isDouble = t - lastTap.t < 0.33 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 60;
  lastTap = isDouble ? { t: -10, x: 0, y: 0 } : { t, x: e.clientX, y: e.clientY };
  if (!p.part) return react("background", undefined, donut.toStage(e.clientX, e.clientY));
  if (isDouble) return react("double_tap", undefined, undefined, e.clientX < donut.centerOnScreen().x ? -1 : 1);
  switch (p.part) {
    case "head":
      return react("head");
    case "face":
      return react("tap");
    case "belly":
      return react("belly");
    case "armL":
    case "armR":
      return react("arm", p.part);
    case "legL":
    case "legR":
      return react("leg", p.part);
  }
}

stage.addEventListener("pointerup", (e) => release(e, false));
stage.addEventListener("pointercancel", (e) => release(e, true));
// No long-press menus, text selection or pinch-zoom on a toy.
document.addEventListener("contextmenu", (e) => e.preventDefault());
document.addEventListener("gesturestart", (e) => e.preventDefault());
document.addEventListener("dblclick", (e) => e.preventDefault(), { passive: false });

/* ---------- idle life ---------- */

const IDLE = ["idleWave", "footTap", "stretch", "idleWave", "footTap"] as const;
let lastZ = 0;

function idle(t: number): void {
  if (pointer || rig.hugging) return;
  if (rig.sleeping) {
    if (t - lastZ > 1.3) {
      lastZ = t;
      fx.spawn("zzz", pose.x + 60, -120, { vx: 25, vy: -45, life: 2.2, size: 0.8 + Math.random() * 0.5 });
    }
    return;
  }
  if (t - lastAction > 40) {
    rig.sleep(t);
    play("yawn");
    return;
  }
  if (rig.busy || t < nextIdle) return;
  const kind = IDLE[Math.floor(Math.random() * IDLE.length)];
  rig.trigger(kind, t, Math.random() < 0.5 ? -1 : 1);
  if (kind === "stretch" && t - lastAction > 20) play("yawn");
  nextIdle = t + 5 + Math.random() * 4;
}

/* ---------- frame loop ---------- */

let prev = now();
function loop(): void {
  const t = now();
  const dt = Math.min(0.05, t - prev);
  prev = t;
  idle(t);
  pose = rig.frame(t, dt);
  donut.render(pose);
  fx.update(dt, performance.now());
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

// Waves hello once it has loaded.
setTimeout(() => rig.trigger("idleWave", now(), 1), 600);
