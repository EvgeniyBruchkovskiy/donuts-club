import type { AdminOrder } from "../../../functions/src/api/contract";
import { adminApi } from "./api";
import { at } from "./i18n";
import { $, kyivToday, toast } from "./ui";

/**
 * Watches today's orders while the admin is open: a new one rings a chime (repeated until someone touches the
 * screen), shows a toast and a count in the tab title. One poll serves the orders feed too.
 */
const POLL_MS = 10_000;
const REPEAT_MS = 15_000;
const KEY = "dc-admin-sound";

let seen: Set<string> | null = null;
let unseen = 0;
let timer = 0;
let bound = false;
let repeat = 0;
let ctx: AudioContext | null = null;
let wake: { release(): Promise<void> } | null = null;
let baseTitle = "";
/** Whether the sound was waiting for a tap when the button went down (the tap itself unlocks it). */
let pressedLocked = false;
const listeners = new Set<(orders: AdminOrder[]) => void>();

/** Ids that weren't there on the previous poll. The first poll only learns what's already there. */
export function freshOrders(known: Set<string> | null, orders: Pick<AdminOrder, "id">[]): string[] {
  if (!known) return [];
  return orders.filter((o) => !known.has(o.id)).map((o) => o.id);
}

function soundOn(): boolean {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
}

function setSoundOn(on: boolean): void {
  try {
    localStorage.setItem(KEY, on ? "on" : "off");
  } catch {
    /* private mode: the choice lasts for this visit */
  }
}

/** Browsers only let a page make sound after a tap; the first tap anywhere unlocks it. */
function unlock(): void {
  if (!ctx) {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    ctx = new Ctor();
  }
  if (ctx.state !== "running") void ctx.resume().then(paint, paint);
}

function audible(): boolean {
  return soundOn() && ctx?.state === "running";
}

function chime(): void {
  if (!ctx || ctx.state !== "running") return;
  const t0 = ctx.currentTime + 0.02;
  [880, 1175, 1568].forEach((hz, i) => {
    const osc = ctx!.createOscillator();
    const gain = ctx!.createGain();
    const t = t0 + i * 0.16;
    osc.type = "triangle";
    osc.frequency.value = hz;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.9, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
    osc.connect(gain).connect(ctx!.destination);
    osc.start(t);
    osc.stop(t + 0.55);
  });
}

function paint(): void {
  const btn = document.getElementById("soundBtn");
  if (!btn) return;
  const on = soundOn();
  const locked = on && ctx?.state !== "running";
  btn.setAttribute("aria-pressed", String(on));
  btn.dataset.state = locked ? "locked" : on ? "on" : "off";
  btn.textContent = locked ? `🔔 ${at("sound_tap")}` : on ? `🔔 ${at("sound_on")}` : `🔕 ${at("sound_off")}`;
  btn.title = on ? at("sound_hint") : "";
  if (!baseTitle) baseTitle = document.title;
  document.title = unseen ? `(${unseen}) ${at("new_order")} — ${baseTitle}` : baseTitle;
}

/** Someone looked: stop ringing. */
function acknowledge(): void {
  if (!unseen) return;
  unseen = 0;
  clearInterval(repeat);
  repeat = 0;
  paint();
}

/** Keeps a tablet's screen on while it waits for orders. */
async function keepAwake(): Promise<void> {
  const wl = (navigator as Navigator & { wakeLock?: { request(type: "screen"): Promise<{ release(): Promise<void> }> } }).wakeLock;
  if (!wl || !soundOn() || document.hidden || wake) return;
  try {
    wake = await wl.request("screen");
    (wake as unknown as EventTarget).addEventListener?.("release", () => (wake = null));
  } catch {
    wake = null;
  }
}

async function poll(): Promise<void> {
  let orders: AdminOrder[];
  try {
    orders = await adminApi.orders(kyivToday());
  } catch {
    return;
  }
  const fresh = freshOrders(seen, orders);
  seen = new Set(orders.map((o) => o.id));
  listeners.forEach((fn) => fn(orders));
  if (!fresh.length) return;
  unseen += fresh.length;
  const first = orders.find((o) => o.id === fresh[0]);
  toast(at("new_order_code", { c: first?.code ?? "" }));
  paint();
  if (audible()) {
    chime();
    clearInterval(repeat);
    repeat = window.setInterval(() => (unseen && audible() ? chime() : acknowledge()), REPEAT_MS);
  }
}

/** The orders feed renders from the same poll instead of asking on its own. */
export function onTodayOrders(fn: (orders: AdminOrder[]) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function refreshNow(): void {
  void poll();
}

export function startOrderAlert(): void {
  baseTitle = document.title;
  const btn = $<HTMLButtonElement>("#soundBtn");
  btn.onclick = () => {
    const on = !soundOn() || pressedLocked;
    pressedLocked = false;
    setSoundOn(on);
    unlock();
    if (on) {
      void keepAwake();
      setTimeout(chime, 60);
    } else {
      acknowledge();
      void wake?.release().catch(() => undefined);
      wake = null;
    }
    paint();
  };
  if (!bound) {
    bound = true;
    for (const ev of ["pointerdown", "keydown"] as const) {
      document.addEventListener(
        ev,
        (e) => {
          if (e.target === btn) pressedLocked = soundOn() && ctx?.state !== "running";
          if (soundOn()) unlock();
          if (e.target !== btn) acknowledge();
        },
        { capture: true, passive: true },
      );
    }
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) {
        if (timer) void keepAwake();
        if (timer) void poll();
      }
    });
  }
  clearInterval(timer);
  timer = window.setInterval(() => void poll(), POLL_MS);
  seen = null;
  paint();
  void poll();
}

/** Signed out: stop asking for orders (a 401 would bounce the login form every poll). */
export function stopOrderAlert(): void {
  clearInterval(timer);
  timer = 0;
  seen = null;
  acknowledge();
  void wake?.release().catch(() => undefined);
  wake = null;
}
