/**
 * Every sound the donut makes, synthesised on the spot with Web Audio: no sample files.
 * The context is created on the first touch (iOS only lets audio start from a gesture),
 * and the mute switch is remembered per device.
 */

export type Sound =
  | "boing"
  | "bloop"
  | "giggle"
  | "wee"
  | "whee"
  | "whoosh"
  | "squeak"
  | "hi"
  | "tune"
  | "pop"
  | "dizzy"
  | "yawn"
  | "oh";

const MUTE_KEY = "kids_muted";

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let muted = readMuted();
let purr: { stop: () => void } | null = null;

function readMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === "1";
  } catch {
    return false;
  }
}

export const isMuted = () => muted;

export function setMuted(value: boolean): void {
  muted = value;
  try {
    localStorage.setItem(MUTE_KEY, value ? "1" : "0");
  } catch {
    /* private mode: just not remembered */
  }
  if (master && ctx) master.gain.setTargetAtTime(value ? 0 : 0.9, ctx.currentTime, 0.02);
  if (value) stopPurr();
}

/** Call from inside a pointer handler: creates or wakes the audio context. */
export function unlockAudio(): void {
  if (!ctx) {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.9;
    // A gentle limiter so overlapping sounds never clip on phone speakers.
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -10;
    comp.ratio.value = 6;
    master.connect(comp).connect(ctx.destination);
    // iOS Safari: playing one silent buffer inside the gesture unlocks output for good.
    const buf = ctx.createBuffer(1, 1, 22050);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(master);
    src.start(0);
  }
  if (ctx.state !== "running") void ctx.resume();
}

/* ---------- building blocks ---------- */

type Env = { attack?: number; hold?: number; release: number; peak?: number };

/** A gain node that rises, holds and falls away, already wired to the master bus. */
function envelope(at: number, { attack = 0.01, hold = 0, release, peak = 0.5 }: Env, dest?: AudioNode): GainNode {
  const g = ctx!.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(peak, at + attack);
  g.gain.setValueAtTime(peak, at + attack + hold);
  g.gain.exponentialRampToValueAtTime(0.0001, at + attack + hold + release);
  g.connect(dest ?? master!);
  return g;
}

function osc(type: OscillatorType, at: number, dur: number, out: AudioNode): OscillatorNode {
  const o = ctx!.createOscillator();
  o.type = type;
  o.connect(out);
  o.start(at);
  o.stop(at + dur + 0.05);
  return o;
}

/** Adds a wobble to a frequency param: rate in Hz, depth in cents. */
function vibrato(param: AudioParam, at: number, dur: number, rate: number, depth: number): void {
  const lfo = ctx!.createOscillator();
  const amt = ctx!.createGain();
  lfo.frequency.value = rate;
  amt.gain.value = depth;
  lfo.connect(amt).connect(param);
  lfo.start(at);
  lfo.stop(at + dur + 0.05);
}

let noiseBuf: AudioBuffer | null = null;
function noise(at: number, dur: number, out: AudioNode): AudioBufferSourceNode {
  if (!noiseBuf) {
    noiseBuf = ctx!.createBuffer(1, ctx!.sampleRate, ctx!.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const n = ctx!.createBufferSource();
  n.buffer = noiseBuf;
  n.loop = true;
  n.connect(out);
  n.start(at);
  n.stop(at + dur + 0.05);
  return n;
}

/** A short sung syllable: a pitch that slides, through a vowel-ish band-pass. */
function voice(at: number, from: number, to: number, dur: number, peak = 0.35, formant = 1400): void {
  const bp = ctx!.createBiquadFilter();
  bp.type = "lowpass";
  bp.frequency.value = formant;
  bp.Q.value = 2;
  const g = envelope(at, { attack: 0.015, hold: dur * 0.3, release: dur * 0.7, peak });
  bp.connect(g);
  const o = osc("triangle", at, dur, bp);
  o.frequency.setValueAtTime(from, at);
  o.frequency.exponentialRampToValueAtTime(to, at + dur);
  const o2 = osc("sine", at, dur, bp);
  o2.frequency.setValueAtTime(from * 2, at);
  o2.frequency.exponentialRampToValueAtTime(to * 2, at + dur);
}

/* ---------- the sounds ---------- */

const SOUNDS: Record<Sound, (t: number) => void> = {
  /** Spring-loaded "boy-oing": a pitch that leaps then wobbles down. */
  boing(t) {
    const g = envelope(t, { attack: 0.005, release: 0.55, peak: 0.45 });
    const o = osc("sine", t, 0.6, g);
    o.frequency.setValueAtTime(140, t);
    o.frequency.exponentialRampToValueAtTime(520, t + 0.08);
    o.frequency.exponentialRampToValueAtTime(260, t + 0.55);
    vibrato(o.frequency, t, 0.6, 16, 70);
    const o2 = osc("triangle", t, 0.25, envelope(t, { attack: 0.003, release: 0.2, peak: 0.15 }));
    o2.frequency.setValueAtTime(90, t);
    o2.frequency.exponentialRampToValueAtTime(60, t + 0.2);
  },
  /** Bubbly "bloop": a fast upward sine sweep. */
  bloop(t) {
    const g = envelope(t, { attack: 0.005, release: 0.16, peak: 0.5 });
    const o = osc("sine", t, 0.18, g);
    o.frequency.setValueAtTime(260, t);
    o.frequency.exponentialRampToValueAtTime(1100, t + 0.12);
    const g2 = envelope(t + 0.09, { attack: 0.005, release: 0.12, peak: 0.25 });
    const o2 = osc("sine", t + 0.09, 0.14, g2);
    o2.frequency.setValueAtTime(400, t + 0.09);
    o2.frequency.exponentialRampToValueAtTime(1500, t + 0.19);
  },
  /** "Hee-hee-hee": falling chirps that get a little lower each time. */
  giggle(t) {
    const base = 820 + Math.random() * 120;
    for (let i = 0; i < 5; i++) {
      const at = t + i * 0.11;
      voice(at, base * (1 - i * 0.05), base * 0.78 * (1 - i * 0.05), 0.09, 0.3, 2200);
    }
  },
  /** "Wheee!" rising slide with a bit of vibrato. */
  wee(t) {
    const g = envelope(t, { attack: 0.03, hold: 0.35, release: 0.25, peak: 0.32 });
    const lp = ctx!.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 2600;
    lp.connect(g);
    const o = osc("triangle", t, 0.65, lp);
    o.frequency.setValueAtTime(380, t);
    o.frequency.exponentialRampToValueAtTime(1300, t + 0.45);
    o.frequency.exponentialRampToValueAtTime(1150, t + 0.62);
    vibrato(o.frequency, t, 0.65, 7, 40);
  },
  /** A longer, higher "wheeee" for the big jump. */
  whee(t) {
    const g = envelope(t, { attack: 0.03, hold: 0.6, release: 0.35, peak: 0.32 });
    const lp = ctx!.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 3000;
    lp.connect(g);
    const o = osc("triangle", t, 1, lp);
    o.frequency.setValueAtTime(420, t);
    o.frequency.exponentialRampToValueAtTime(1700, t + 0.55);
    o.frequency.exponentialRampToValueAtTime(700, t + 0.95);
    vibrato(o.frequency, t, 1, 8, 50);
  },
  /** Air rushing past: band-passed noise sweeping up and down. */
  whoosh(t) {
    const bp = ctx!.createBiquadFilter();
    bp.type = "bandpass";
    bp.Q.value = 1.4;
    bp.frequency.setValueAtTime(400, t);
    bp.frequency.exponentialRampToValueAtTime(2400, t + 0.25);
    bp.frequency.exponentialRampToValueAtTime(600, t + 0.55);
    bp.connect(envelope(t, { attack: 0.08, hold: 0.15, release: 0.35, peak: 0.35 }));
    noise(t, 0.6, bp);
  },
  /** Rubber-toy squeak. */
  squeak(t) {
    const lp = ctx!.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 3500;
    lp.connect(envelope(t, { attack: 0.01, hold: 0.06, release: 0.1, peak: 0.18 }));
    const o = osc("square", t, 0.18, lp);
    o.frequency.setValueAtTime(1100, t);
    o.frequency.linearRampToValueAtTime(1600, t + 0.07);
    o.frequency.linearRampToValueAtTime(1250, t + 0.16);
    vibrato(o.frequency, t, 0.18, 30, 60);
  },
  /** "Hi!" — two notes up, like a little hello. */
  hi(t) {
    voice(t, 520, 600, 0.12, 0.3, 1800);
    voice(t + 0.13, 700, 900, 0.2, 0.32, 2000);
  },
  /** A four-note dance tune on a soft marimba. */
  tune(t) {
    const notes = [523, 659, 784, 1047, 784, 1047];
    notes.forEach((f, i) => {
      const at = t + i * 0.16;
      const o = osc("sine", at, 0.3, envelope(at, { attack: 0.004, release: 0.28, peak: 0.32 }));
      o.frequency.value = f;
      const o2 = osc("sine", at, 0.12, envelope(at, { attack: 0.002, release: 0.08, peak: 0.08 }));
      o2.frequency.value = f * 4;
    });
  },
  /** A soap bubble popping. */
  pop(t) {
    const o = osc("sine", t, 0.08, envelope(t, { attack: 0.002, release: 0.07, peak: 0.4 }));
    o.frequency.setValueAtTime(900 + Math.random() * 500, t);
    o.frequency.exponentialRampToValueAtTime(300, t + 0.07);
    const hp = ctx!.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 3000;
    hp.connect(envelope(t, { attack: 0.001, release: 0.03, peak: 0.12 }));
    noise(t, 0.04, hp);
  },
  /** Woozy "woo-oo-oo" sliding down. */
  dizzy(t) {
    const g = envelope(t, { attack: 0.04, hold: 0.6, release: 0.5, peak: 0.28 });
    const o = osc("triangle", t, 1.2, g);
    o.frequency.setValueAtTime(700, t);
    o.frequency.exponentialRampToValueAtTime(260, t + 1.1);
    vibrato(o.frequency, t, 1.2, 5, 180);
  },
  /** A sleepy yawn: up a little, then a long sigh down. */
  yawn(t) {
    voice(t, 300, 480, 0.4, 0.22, 900);
    voice(t + 0.4, 480, 200, 0.9, 0.2, 700);
  },
  /** Surprised "oh!" */
  oh(t) {
    voice(t, 450, 720, 0.16, 0.3, 1500);
  },
};

export function play(sound: Sound, delay = 0): void {
  if (muted || !ctx || ctx.state !== "running") return;
  SOUNDS[sound](ctx.currentTime + 0.01 + delay);
}

/** A soft contented hum while the donut is being hugged. */
export function startPurr(): void {
  if (muted || !ctx || ctx.state !== "running" || purr) return;
  const t = ctx.currentTime;
  const out = ctx.createGain();
  out.gain.setValueAtTime(0.0001, t);
  out.gain.exponentialRampToValueAtTime(0.22, t + 0.25);
  out.connect(master!);
  const lp = ctx.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = 700;
  lp.connect(out);
  const tremolo = ctx.createGain();
  tremolo.gain.value = 0.6;
  tremolo.connect(lp);
  const o = ctx.createOscillator();
  o.type = "triangle";
  o.frequency.value = 196;
  o.connect(tremolo);
  const o2 = ctx.createOscillator();
  o2.type = "sine";
  o2.frequency.value = 294;
  o2.connect(tremolo);
  const lfo = ctx.createOscillator();
  const depth = ctx.createGain();
  lfo.frequency.value = 3.2;
  depth.gain.value = 0.4;
  lfo.connect(depth).connect(tremolo.gain);
  [o, o2, lfo].forEach((n) => n.start(t));
  const c = ctx;
  purr = {
    stop() {
      const now = c.currentTime;
      out.gain.cancelScheduledValues(now);
      out.gain.setValueAtTime(Math.max(out.gain.value, 0.0001), now);
      out.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);
      [o, o2, lfo].forEach((n) => n.stop(now + 0.25));
    },
  };
}

export function stopPurr(): void {
  purr?.stop();
  purr = null;
}
