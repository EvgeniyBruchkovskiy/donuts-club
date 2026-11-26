/**
 * The donut itself: an SVG puppet whose parts (arms, legs, eyes, mouth) move on their own,
 * plus a particle layer for hearts, stars, notes and sprinkles. It only draws a Pose —
 * deciding what the pose is belongs to the rig.
 */

const NS = "http://www.w3.org/2000/svg";

export type Eyes = "open" | "happy" | "closed" | "wide" | "dizzy" | "wink";
export type Mouth = "smile" | "open" | "grin" | "o" | "wobble" | "tongue";

export type Pose = {
  /** Sideways drift and hop height, in body units (the donut is ~270 wide). */
  x: number;
  hop: number;
  /** Lean around the feet and somersault around the middle, degrees. */
  lean: number;
  flip: number;
  sx: number;
  sy: number;
  /** Turning round: 1 facing us, -1 showing the back, values between squash it sideways. */
  turn: number;
  /** Limb angles in degrees; positive raises an arm / kicks a leg outward. */
  armL: number;
  armR: number;
  legL: number;
  legR: number;
  lookX: number;
  lookY: number;
  /** 0 open … 1 shut. */
  blink: number;
  blush: number;
  eyes: Eyes;
  mouth: Mouth;
};

export const restPose = (): Pose => ({
  x: 0,
  hop: 0,
  lean: 0,
  flip: 0,
  sx: 1,
  sy: 1,
  turn: 1,
  armL: -45,
  armR: -45,
  legL: 0,
  legR: 0,
  lookX: 0,
  lookY: 0,
  blink: 0,
  blush: 0.5,
  eyes: "open",
  mouth: "smile",
});

/** Ground line under the shoes, in body coordinates; squash and lean pivot here. */
const GROUND = 166;

export type Part = "head" | "face" | "belly" | "armL" | "armR" | "legL" | "legR";

const C = {
  pink: "#FF6FA6",
  pinkD: "#FF4E93",
  dough: "#E9A85C",
  doughD: "#C98544",
  cream: "#FFF6EC",
  ink: "#3B2415",
  mint: "#57D4B6",
  yellow: "#FFC93C",
  blue: "#63BFFF",
  purple: "#B98CFF",
};

const SPRINKLES: [number, number, number, string][] = [
  [-92, -40, 30, C.mint],
  [-70, -70, -20, C.yellow],
  [-40, -86, 60, C.blue],
  [-104, -12, -50, C.purple],
  [-58, -22, 15, C.cream],
  [-22, -20, -35, C.yellow],
  [30, -22, 40, C.mint],
  [62, -30, -10, C.purple],
  [92, -46, 70, C.yellow],
  [48, -82, -40, C.cream],
  [80, -72, 20, C.blue],
  [104, -14, -25, C.cream],
  [12, -92, 5, C.purple],
  [-8, -6, 80, C.blue],
];

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, parent?: Element): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  parent?.appendChild(e);
  return e;
}

/** The pink glaze: smooth over the top, dripping at the bottom edge. */
function glazePath(): string {
  const drips = [
    { x: 100, w: 26, d: 30 },
    { x: 58, w: 18, d: 10 },
    { x: 0, w: 22, d: 14 },
    { x: -60, w: 16, d: 9 },
    { x: -98, w: 26, d: 28 },
  ];
  const base = 2;
  let d = `M -131 -4 A 131 106 0 0 1 131 -4 C 130 2 124 4 ${drips[0].x + drips[0].w / 2 + 6} ${base}`;
  drips.forEach((dr, i) => {
    const r = dr.x + dr.w / 2;
    const l = dr.x - dr.w / 2;
    const y = base + dr.d;
    d += ` L ${r} ${base} C ${r} ${y - dr.w * 0.2} ${r - 1} ${y} ${dr.x} ${y} C ${l + 1} ${y} ${l} ${y - dr.w * 0.2} ${l} ${base}`;
    const next = drips[i + 1];
    if (next) {
      const nr = next.x + next.w / 2;
      d += ` Q ${(l + nr) / 2} ${base - 7} ${nr} ${base}`;
    }
  });
  d += ` C -124 4 -130 2 -131 -4 Z`;
  return d;
}

function limb(parent: Element, part: Part, kind: "arm" | "leg", side: -1 | 1): SVGGElement {
  // Each limb is drawn for the left side and mirrored for the right, so one angle means the same move on both.
  const mirror = el("g", { transform: side === 1 ? "scale(-1 1)" : "" }, parent);
  const g = el("g", { "data-part": part }, mirror);
  if (kind === "arm") {
    const d = "M 0 0 Q -30 -8 -58 2";
    el("path", { d, stroke: "transparent", "stroke-width": 56, fill: "none", "stroke-linecap": "round" }, g);
    el("path", { d, stroke: C.ink, "stroke-width": 24, fill: "none", "stroke-linecap": "round" }, g);
    el("path", { d, stroke: C.dough, "stroke-width": 14, fill: "none", "stroke-linecap": "round" }, g);
    el("circle", { cx: -66, cy: 4, r: 15, fill: C.cream, stroke: C.ink, "stroke-width": 5 }, g);
    el("path", { d: "M -72 -6 q 6 -3 10 2", stroke: C.ink, "stroke-width": 3, fill: "none", "stroke-linecap": "round", opacity: 0.35 }, g);
  } else {
    const d = "M 0 0 L 0 44";
    el("path", { d, stroke: "transparent", "stroke-width": 60, fill: "none", "stroke-linecap": "round" }, g);
    el("path", { d, stroke: C.ink, "stroke-width": 24, fill: "none", "stroke-linecap": "round" }, g);
    el("path", { d, stroke: C.dough, "stroke-width": 14, fill: "none", "stroke-linecap": "round" }, g);
    el("path", { d: "M -34 62 C -36 44 -16 40 2 46 C 14 50 14 64 6 66 Z", fill: C.mint, stroke: C.ink, "stroke-width": 5, "stroke-linejoin": "round" }, g);
    el("path", { d: "M -26 52 q 6 -6 14 -4", stroke: C.cream, "stroke-width": 4, fill: "none", "stroke-linecap": "round" }, g);
  }
  return g;
}

function eye(parent: Element, x: number): { root: SVGGElement; lid: SVGGElement; shapes: Record<"open" | "happy" | "closed" | "dizzy", SVGElement> } {
  const root = el("g", { transform: `translate(${x} 30)` }, parent);
  const lid = el("g", {}, root);
  const open = el("g", {}, lid);
  el("ellipse", { rx: 16, ry: 20, fill: C.ink }, open);
  el("circle", { cx: -5, cy: -8, r: 6.5, fill: "#fff" }, open);
  el("circle", { cx: 6, cy: 6, r: 3, fill: "#fff" }, open);
  const stroke = { stroke: C.ink, "stroke-width": 6, fill: "none", "stroke-linecap": "round", "stroke-linejoin": "round" };
  const happy = el("path", { d: "M -15 6 Q 0 -16 15 6", ...stroke }, root);
  const closed = el("path", { d: "M -15 -2 Q 0 12 15 -2", ...stroke }, root);
  const dizzy = el("path", { d: "M 0 0 m -2 0 a 2 2 0 1 1 4 0 a 6 6 0 1 1 -12 0 a 10 10 0 1 1 20 0 a 14 14 0 1 1 -28 0", ...stroke, "stroke-width": 4.5 }, root);
  return { root, lid, shapes: { open, happy, closed, dizzy } };
}

export class Donut {
  readonly svg: SVGSVGElement;
  private body: SVGGElement;
  private shadow: SVGEllipseElement;
  private face: SVGGElement;
  private back: SVGGElement;
  private limbs: Record<"armL" | "armR" | "legL" | "legR", SVGGElement>;
  private eyesL: ReturnType<typeof eye>;
  private eyesR: ReturnType<typeof eye>;
  private mouths: Record<Mouth, SVGElement>;
  private cheeks: SVGGElement;
  private fx: SVGGElement;
  private shown: { eyes?: string; mouth?: Mouth; back?: boolean } = {};

  constructor(host: HTMLElement) {
    this.svg = el("svg", { viewBox: "-210 -230 420 430", class: "kids-donut", "aria-hidden": "true" });
    host.appendChild(this.svg);
    const defs = el("defs", {}, this.svg);
    const dg = el("radialGradient", { id: "kdDough", cx: "45%", cy: "30%", r: "75%" }, defs);
    el("stop", { offset: "0%", "stop-color": "#F6C07E" }, dg);
    el("stop", { offset: "70%", "stop-color": C.dough }, dg);
    el("stop", { offset: "100%", "stop-color": C.doughD }, dg);
    const gg = el("linearGradient", { id: "kdGlaze", x1: "0", y1: "0", x2: "0", y2: "1" }, defs);
    el("stop", { offset: "0%", "stop-color": "#FF8DBA" }, gg);
    el("stop", { offset: "100%", "stop-color": C.pink }, gg);

    this.shadow = el("ellipse", { cx: 0, cy: GROUND + 4, rx: 110, ry: 14, fill: C.ink, opacity: 0.14 }, this.svg);
    this.body = el("g", {}, this.svg);

    this.limbs = {
      legL: limb(el("g", { transform: "translate(-48 96)" }, this.body), "legL", "leg", -1),
      legR: limb(el("g", { transform: "translate(48 96)" }, this.body), "legR", "leg", 1),
    } as Donut["limbs"];

    const torso = el("g", { "data-part": "body" }, this.body);
    el("ellipse", { rx: 135, ry: 112, fill: "url(#kdDough)", stroke: C.ink, "stroke-width": 6 }, torso);
    el("path", { d: "M -110 64 Q 0 128 110 64", stroke: C.doughD, "stroke-width": 8, fill: "none", "stroke-linecap": "round", opacity: 0.45 }, torso);
    el("path", { d: glazePath(), fill: "url(#kdGlaze)", stroke: C.ink, "stroke-width": 5, "stroke-linejoin": "round" }, torso);
    // The hole, seen from a little above.
    el("ellipse", { cx: 0, cy: -52, rx: 38, ry: 16, fill: C.doughD, stroke: C.ink, "stroke-width": 5 }, torso);
    el("path", { d: "M -30 -46 Q 0 -34 30 -46", stroke: "#A86A31", "stroke-width": 5, fill: "none", "stroke-linecap": "round" }, torso);
    for (const [x, y, r, color] of SPRINKLES) {
      el("rect", { x: -8, y: -3, width: 16, height: 6, rx: 3, fill: color, stroke: C.ink, "stroke-width": 1.5, transform: `translate(${x} ${y}) rotate(${r})` }, torso);
    }
    el("path", { d: "M -100 -50 Q -84 -84 -44 -94", stroke: "#fff", "stroke-width": 9, fill: "none", "stroke-linecap": "round", opacity: 0.55 }, torso);

    this.back = el("g", {}, torso);
    el("path", { d: "M -60 60 Q 0 84 60 60", stroke: C.doughD, "stroke-width": 6, fill: "none", "stroke-linecap": "round", opacity: 0.5 }, this.back);

    this.face = el("g", {}, torso);
    this.cheeks = el("g", {}, this.face);
    el("ellipse", { cx: -82, cy: 56, rx: 16, ry: 10, fill: C.pinkD }, this.cheeks);
    el("ellipse", { cx: 82, cy: 56, rx: 16, ry: 10, fill: C.pinkD }, this.cheeks);
    this.eyesL = eye(this.face, -44);
    this.eyesR = eye(this.face, 44);

    const mouth = el("g", { transform: "translate(0 66)" }, this.face);
    const line = { stroke: C.ink, "stroke-width": 5.5, fill: "none", "stroke-linecap": "round", "stroke-linejoin": "round" };
    const fillMouth = { fill: "#7A2E2A", stroke: C.ink, "stroke-width": 5, "stroke-linejoin": "round" };
    const open = el("g", {}, mouth);
    el("path", { d: "M -17 -5 Q 0 -1 17 -5 Q 15 20 0 20 Q -15 20 -17 -5 Z", ...fillMouth }, open);
    el("ellipse", { cx: 0, cy: 13, rx: 8, ry: 4.5, fill: C.pink }, open);
    const grin = el("g", {}, mouth);
    el("path", { d: "M -24 -8 Q 0 -2 24 -8 Q 22 28 0 28 Q -22 28 -24 -8 Z", ...fillMouth }, grin);
    el("ellipse", { cx: 0, cy: 19, rx: 11, ry: 6, fill: C.pink }, grin);
    const tongue = el("g", {}, mouth);
    el("path", { d: "M -6 2 Q -6 16 1 16 Q 8 16 8 2 Z", fill: C.pink, stroke: C.ink, "stroke-width": 4 }, tongue);
    el("path", { d: "M -15 -3 Q 0 10 15 -3", ...line }, tongue);
    this.mouths = {
      smile: el("path", { d: "M -15 -3 Q 0 11 15 -3", ...line }, mouth),
      open,
      grin,
      o: el("ellipse", { cx: 0, cy: 4, rx: 8, ry: 10, ...fillMouth }, mouth),
      wobble: el("path", { d: "M -18 2 q 4.5 -6 9 0 t 9 0 t 9 0 t 9 0", ...line, "stroke-width": 4.5 }, mouth),
      tongue,
    };

    // Arms go in front of the body so a raised, waving hand is never hidden behind it.
    this.limbs.armL = limb(el("g", { transform: "translate(-124 24)" }, this.body), "armL", "arm", -1);
    this.limbs.armR = limb(el("g", { transform: "translate(124 24)" }, this.body), "armR", "arm", 1);

    this.fx = el("g", {}, this.svg);
  }

  render(p: Pose): void {
    const turn = Math.abs(p.turn) < 0.04 ? 0.04 * Math.sign(p.turn || 1) : p.turn;
    this.body.setAttribute(
      "transform",
      `translate(${p.x.toFixed(1)} ${(-p.hop).toFixed(1)}) rotate(${p.lean.toFixed(2)} 0 ${GROUND}) rotate(${p.flip.toFixed(1)} 0 0) ` +
        `translate(0 ${GROUND}) scale(${(p.sx * turn).toFixed(3)} ${p.sy.toFixed(3)}) translate(0 ${-GROUND})`,
    );
    const lift = Math.max(0, Math.min(1, p.hop / 220));
    this.shadow.setAttribute("transform", `translate(${(p.x * 0.8).toFixed(1)} 0) scale(${(p.sx * (1 - 0.55 * lift)).toFixed(3)} 1)`);
    this.shadow.setAttribute("opacity", (0.14 * (1 - 0.6 * lift)).toFixed(3));

    this.limbs.armL.setAttribute("transform", `rotate(${p.armL.toFixed(1)})`);
    this.limbs.armR.setAttribute("transform", `rotate(${p.armR.toFixed(1)})`);
    this.limbs.legL.setAttribute("transform", `rotate(${p.legL.toFixed(1)})`);
    this.limbs.legR.setAttribute("transform", `rotate(${p.legR.toFixed(1)})`);

    const back = turn < 0;
    if (this.shown.back !== back) {
      this.shown.back = back;
      this.face.style.display = back ? "none" : "";
      this.back.style.display = back ? "" : "none";
    }
    this.face.setAttribute("transform", `translate(${(p.lookX * 9).toFixed(1)} ${(p.lookY * 6).toFixed(1)})`);
    this.cheeks.setAttribute("opacity", (0.25 + 0.4 * p.blush).toFixed(2));

    const eyesKey = `${p.eyes}`;
    if (this.shown.eyes !== eyesKey) {
      this.shown.eyes = eyesKey;
      const left: keyof ReturnType<typeof eye>["shapes"] = p.eyes === "wide" || p.eyes === "wink" ? "open" : p.eyes;
      const right: keyof ReturnType<typeof eye>["shapes"] = p.eyes === "wink" ? "happy" : left;
      for (const [e, which] of [
        [this.eyesL, left],
        [this.eyesR, right],
      ] as const) {
        for (const [k, s] of Object.entries(e.shapes)) s.style.display = k === which ? "" : "none";
        e.lid.style.display = which === "open" ? "" : "none";
      }
    }
    const wide = p.eyes === "wide" ? 1.18 : 1;
    const lid = `scale(${wide} ${(wide * Math.max(0.08, 1 - p.blink)).toFixed(3)})`;
    this.eyesL.lid.setAttribute("transform", lid);
    this.eyesR.lid.setAttribute("transform", lid);

    if (this.shown.mouth !== p.mouth) {
      this.shown.mouth = p.mouth;
      for (const [k, m] of Object.entries(this.mouths)) m.style.display = k === p.mouth ? "" : "none";
    }
  }

  /** Which part of the donut a touch landed on, or null for the background. */
  partAt(target: EventTarget | null, clientX: number, clientY: number): Part | null {
    const hit = (target as Element | null)?.closest?.("[data-part]") as SVGElement | null;
    const part = hit?.dataset.part;
    if (!part) return null;
    if (part !== "body") return part as Part;
    const local = this.toLocal(this.body, clientX, clientY);
    return local.y < 8 ? "head" : local.y < 58 ? "face" : "belly";
  }

  /** Converts screen coordinates into the donut's stage coordinates. */
  toStage(clientX: number, clientY: number): { x: number; y: number } {
    return this.toLocal(this.svg, clientX, clientY);
  }

  /** The middle of the donut on screen, for following a finger going round it. */
  centerOnScreen(): { x: number; y: number } {
    const m = this.body.getScreenCTM();
    if (!m) return { x: innerWidth / 2, y: innerHeight / 2 };
    return { x: m.e, y: m.f };
  }

  /** Stage units per CSS pixel, so gestures can be measured against the donut's size. */
  scale(): number {
    const m = this.svg.getScreenCTM();
    return m ? 1 / m.a : 1;
  }

  private toLocal(g: SVGGraphicsElement, clientX: number, clientY: number): { x: number; y: number } {
    const m = g.getScreenCTM();
    if (!m) return { x: 0, y: 0 };
    const pt = new DOMPoint(clientX, clientY).matrixTransform(m.inverse());
    return { x: pt.x, y: pt.y };
  }

  get fxLayer(): SVGGElement {
    return this.fx;
  }
}

/* ---------- particles ---------- */

export type ParticleKind = "heart" | "star" | "note" | "sprinkle" | "zzz" | "bubble";

type Particle = { node: SVGElement; x: number; y: number; vx: number; vy: number; g: number; spin: number; rot: number; born: number; life: number; size: number; still: boolean };

const SPRINKLE_COLORS = [C.mint, C.yellow, C.blue, C.purple, C.pink];

export class Particles {
  private list: Particle[] = [];
  constructor(
    private layer: SVGGElement,
    private reduced: () => boolean,
  ) {}

  spawn(kind: ParticleKind, x: number, y: number, opts: { vx?: number; vy?: number; g?: number; life?: number; size?: number } = {}): void {
    const still = this.reduced();
    const node = this.make(kind);
    this.layer.appendChild(node);
    this.list.push({
      node,
      x,
      y,
      vx: still ? 0 : (opts.vx ?? 0),
      vy: still ? -12 : (opts.vy ?? -60),
      g: still ? 0 : (opts.g ?? 0),
      spin: still ? 0 : (Math.random() - 0.5) * 200,
      rot: (Math.random() - 0.5) * 30,
      born: performance.now(),
      life: opts.life ?? 1.2,
      size: opts.size ?? 1,
      still,
    });
    if (this.list.length > 80) this.list.shift()!.node.remove();
  }

  burst(kind: ParticleKind, x: number, y: number, n: number, speed = 220): void {
    for (let i = 0; i < n; i++) {
      const a = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.1;
      const s = speed * (0.6 + Math.random() * 0.6);
      this.spawn(kind, x, y, { vx: Math.cos(a) * s, vy: Math.sin(a) * s, g: 520, life: 0.9 + Math.random() * 0.4, size: 0.8 + Math.random() * 0.5 });
    }
  }

  update(dt: number, now: number): void {
    this.list = this.list.filter((p) => {
      const age = (now - p.born) / 1000;
      const k = age / p.life;
      if (k >= 1) {
        p.node.remove();
        return false;
      }
      p.vy += p.g * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.spin * dt;
      const pop = Math.min(1, age / 0.12);
      const s = p.size * (p.still ? 1 : 0.6 + 0.4 * pop);
      p.node.setAttribute("transform", `translate(${p.x.toFixed(1)} ${p.y.toFixed(1)}) rotate(${p.rot.toFixed(0)}) scale(${s.toFixed(2)})`);
      p.node.setAttribute("opacity", (pop * (1 - Math.pow(k, 3))).toFixed(2));
      return true;
    });
  }

  private make(kind: ParticleKind): SVGElement {
    switch (kind) {
      case "heart":
        return el("path", { d: "M 0 8 C -14 -2 -14 -14 -6 -15 C -2 -15 0 -12 0 -10 C 0 -12 2 -15 6 -15 C 14 -14 14 -2 0 8 Z", fill: C.pink, stroke: C.ink, "stroke-width": 2.5, "stroke-linejoin": "round" });
      case "star":
        return el("path", { d: "M 0 -14 L 4 -4 L 14 -4 L 6 3 L 9 13 L 0 7 L -9 13 L -6 3 L -14 -4 L -4 -4 Z", fill: C.yellow, stroke: C.ink, "stroke-width": 2.5, "stroke-linejoin": "round" });
      case "note": {
        const g = el("g");
        const color = SPRINKLE_COLORS[Math.floor(Math.random() * SPRINKLE_COLORS.length)];
        el("path", { d: "M 4 6 L 4 -14 L 14 -10", stroke: C.ink, "stroke-width": 3.5, fill: "none", "stroke-linecap": "round", "stroke-linejoin": "round" }, g);
        el("ellipse", { cx: -1, cy: 7, rx: 7, ry: 5.5, fill: color, stroke: C.ink, "stroke-width": 2.5 }, g);
        return g;
      }
      case "sprinkle": {
        const color = SPRINKLE_COLORS[Math.floor(Math.random() * SPRINKLE_COLORS.length)];
        return el("rect", { x: -9, y: -3.5, width: 18, height: 7, rx: 3.5, fill: color, stroke: C.ink, "stroke-width": 1.8 });
      }
      case "zzz": {
        const t = el("text", { "text-anchor": "middle", "font-family": "Fredoka, sans-serif", "font-weight": 700, "font-size": 30, fill: C.purple, stroke: C.ink, "stroke-width": 1.5 });
        t.textContent = "z";
        return t;
      }
      case "bubble": {
        const g = el("g");
        el("circle", { r: 16, fill: "rgba(99,191,255,.25)", stroke: C.blue, "stroke-width": 3 }, g);
        el("path", { d: "M -8 -6 Q -6 -10 -1 -11", stroke: "#fff", "stroke-width": 3, fill: "none", "stroke-linecap": "round" }, g);
        return g;
      }
    }
  }
}
