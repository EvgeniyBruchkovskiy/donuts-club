// How each donut from the menu looks in «Глазур»: glaze, dough, what lies on it and what the player throws.

export type Piece =
  | "marshmallow"
  | "cherry"
  | "choco"
  | "sprinkle"
  | "mms"
  | "pearl"
  | "blueberry"
  | "oreo"
  | "coconut"
  | "bead"
  | "caramel"
  | "nut";
export type Decor = "none" | "sprinkles" | "nonpareils" | "coconut" | "crumbs" | "drizzle" | "eyes";

export interface Recipe {
  name: string;
  photo: string;
  /** Glaze: base, highlight, shadow. */
  glaze: [string, string, string];
  /** Dough: light, base, dark. */
  dough: [string, string, string];
  piece: Piece;
  decor: Decor;
  /** What the player throws, in the accusative: «кинути …». */
  throwName: string;
}

const DOUGH: [string, string, string] = ["#F8D6A0", "#E6AC66", "#B47333"];
const CHOC: [string, string, string] = ["#8E5838", "#683722", "#3C1D0E"];
const PURPLE: [string, string, string] = ["#9A86BF", "#6F5A90", "#433460"];
const DARK: [string, string, string] = ["#5E4A45", "#3A2C2A", "#1C1413"];

export const DONUTS: Recipe[] = [
  { name: "Маршмелоу", photo: "/img/marshmallow.webp", glaze: ["#F7A1C4", "#FFCBE0", "#DE77A2"], dough: DOUGH, piece: "marshmallow", decor: "none", throwName: "маршмелоу" },
  { name: "Вишня-ваніль", photo: "/img/strawberry.webp", glaze: ["#FF8CC0", "#FFB9DA", "#E3609E"], dough: DOUGH, piece: "cherry", decor: "sprinkles", throwName: "вишеньки" },
  { name: "Шоко бум", photo: "/img/choco.webp", glaze: ["#4E2A18", "#7E4D30", "#2C160B"], dough: CHOC, piece: "choco", decor: "none", throwName: "шоколад" },
  { name: "Дон лимон", photo: "/img/don_limon.webp", glaze: ["#FFE04A", "#FFF29A", "#E8B91C"], dough: DOUGH, piece: "sprinkle", decor: "eyes", throwName: "посипку" },
  { name: "Донат з M&M's", photo: "/img/mms.webp", glaze: ["#45271A", "#704833", "#27150C"], dough: DOUGH, piece: "mms", decor: "none", throwName: "драже" },
  { name: "Блу біч", photo: "/img/blue_beach.webp", glaze: ["#8E9BEA", "#B8C1F6", "#6A76CC"], dough: DOUGH, piece: "pearl", decor: "nonpareils", throwName: "перлинки" },
  { name: "Чорничний бум", photo: "/img/blueberry.webp", glaze: ["#D5C4F3", "#EDE3FF", "#AE98D8"], dough: PURPLE, piece: "blueberry", decor: "none", throwName: "чорницю" },
  { name: "Донат OREO", photo: "/img/oreo.webp", glaze: ["#F6F1EA", "#FFFFFF", "#D6CCBF"], dough: DARK, piece: "oreo", decor: "crumbs", throwName: "печиво OREO" },
  { name: "Коко айленд", photo: "/img/coco.webp", glaze: ["#F6ECEF", "#FFFFFF", "#D8C9CF"], dough: DOUGH, piece: "coconut", decor: "coconut", throwName: "кокосову стружку" },
  { name: "Дон мелон", photo: "/img/donmelon.webp", glaze: ["#FF9468", "#FFBC99", "#E56C3D"], dough: DOUGH, piece: "bead", decor: "drizzle", throwName: "намистинки" },
  { name: "Солона карамель", photo: "/img/donut_saltcaramel.webp", glaze: ["#FFF0DA", "#FFFBF3", "#E8CFA8"], dough: DOUGH, piece: "caramel", decor: "none", throwName: "карамель" },
  { name: "Горіховий донат", photo: "/img/nut.webp", glaze: ["#A9DB8E", "#CDEFB8", "#82BD63"], dough: DOUGH, piece: "nut", decor: "none", throwName: "горішки" },
];

/** Radii, in units of the donut's outer radius R. */
export const HOLE = 0.28;
/** Where a thrown piece lands (centre of the piece). */
export const LAND = 0.72;
/** Plate radius. */
export const PLATE = 1.3;

function prng(seed: number): () => number {
  let s = seed % 233280;
  return () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
}

type Ctx = CanvasRenderingContext2D;

function circle(c: Ctx, x: number, y: number, r: number): void {
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
}

function blob(c: Ctx, r: () => number, n: number, rad: number, jitter: number): void {
  c.beginPath();
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + r() * 0.4;
    const d = rad * (1 - jitter + r() * jitter * 2);
    if (i === 0) c.moveTo(Math.cos(a) * d, Math.sin(a) * d);
    else c.lineTo(Math.cos(a) * d, Math.sin(a) * d);
  }
  c.closePath();
}

function glossy(c: Ctx, r: number, hi: string, mid: string, lo: string): CanvasGradient {
  const g = c.createRadialGradient(-r * 0.35, -r * 0.4, r * 0.1, 0, 0, r);
  g.addColorStop(0, hi);
  g.addColorStop(0.55, mid);
  g.addColorStop(1, lo);
  return g;
}

const SPRINKLES = ["#FF5C8A", "#FFC93C", "#57D4B6", "#63BFFF", "#B98CFF", "#FFFFFF", "#FF8A3D"];
const MMS = ["#E8362F", "#FFD12E", "#2FB457", "#2E7FE0", "#FF8A1E", "#7A4426"];

/** Draws one topping centred on (0,0), sized for a donut of radius s. */
export function drawPiece(c: Ctx, kind: Piece, v: number, size: number): void {
  const s = size * 1.3;
  const r = prng(v * 131 + 7);
  c.lineJoin = "round";
  switch (kind) {
    case "marshmallow": {
      const w = 0.15 * s;
      c.fillStyle = "#E4D3DA";
      c.beginPath();
      c.roundRect(-w / 2, -w / 2 + s * 0.014, w, w, w * 0.28);
      c.fill();
      const g = c.createLinearGradient(-w / 2, -w / 2, w / 2, w / 2);
      g.addColorStop(0, "#FFFFFF");
      g.addColorStop(1, "#F3E8EC");
      c.fillStyle = g;
      c.beginPath();
      c.roundRect(-w / 2, -w / 2, w, w, w * 0.28);
      c.fill();
      c.strokeStyle = "rgba(170,120,140,.22)";
      c.lineWidth = s * 0.006;
      c.stroke();
      break;
    }
    case "cherry": {
      c.strokeStyle = "#5F7D2A";
      c.lineWidth = s * 0.014;
      c.lineCap = "round";
      c.beginPath();
      c.moveTo(0, -s * 0.05);
      c.quadraticCurveTo(s * 0.02, -s * 0.12, s * 0.07, -s * 0.15);
      c.stroke();
      const rr = s * 0.068;
      circle(c, 0, 0, rr);
      c.fillStyle = glossy(c, rr, "#FF7A88", "#D9132F", "#7E0014");
      c.fill();
      c.fillStyle = "rgba(255,255,255,.75)";
      c.beginPath();
      c.ellipse(-rr * 0.35, -rr * 0.4, rr * 0.22, rr * 0.14, -0.6, 0, Math.PI * 2);
      c.fill();
      break;
    }
    case "choco": {
      c.fillStyle = "#2E160A";
      blob(c, r, 5, s * 0.08, 0.25);
      c.fill();
      c.save();
      c.translate(-s * 0.008, -s * 0.01);
      c.fillStyle = "#6B3B22";
      blob(c, prng(v * 131 + 7), 5, s * 0.07, 0.25);
      c.fill();
      c.fillStyle = "rgba(255,220,190,.22)";
      blob(c, prng(v * 17 + 3), 4, s * 0.035, 0.2);
      c.fill();
      c.restore();
      break;
    }
    case "sprinkle": {
      const w = s * 0.16;
      const h = s * 0.045;
      c.fillStyle = SPRINKLES[v % SPRINKLES.length];
      c.beginPath();
      c.roundRect(-w / 2, -h / 2, w, h, h / 2);
      c.fill();
      c.strokeStyle = "rgba(0,0,0,.12)";
      c.lineWidth = s * 0.005;
      c.stroke();
      c.strokeStyle = "rgba(255,255,255,.55)";
      c.lineWidth = h * 0.25;
      c.lineCap = "round";
      c.beginPath();
      c.moveTo(-w * 0.3, -h * 0.15);
      c.lineTo(w * 0.3, -h * 0.15);
      c.stroke();
      break;
    }
    case "mms": {
      const rr = s * 0.072;
      const col = MMS[v % MMS.length];
      c.fillStyle = "rgba(0,0,0,.25)";
      circle(c, 0, s * 0.01, rr);
      c.fill();
      circle(c, 0, 0, rr);
      c.fillStyle = glossy(c, rr, "rgba(255,255,255,.9)", col, col);
      c.fill();
      circle(c, 0, 0, rr);
      c.fillStyle = col;
      c.globalAlpha = 0.55;
      c.fill();
      c.globalAlpha = 1;
      c.fillStyle = "#fff";
      c.font = `700 ${rr * 1.05}px Fredoka, sans-serif`;
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillText("m", 0, rr * 0.05);
      break;
    }
    case "pearl":
    case "bead": {
      const rr = s * (kind === "pearl" ? 0.058 : 0.05);
      const pal = kind === "pearl" ? ["#FFFFFF", "#F2F2FA", "#B9BCD6"] : ["#FF8F7E", "#C7372D", "#5E1009"];
      c.fillStyle = "rgba(0,0,0,.18)";
      circle(c, 0, rr * 0.25, rr);
      c.fill();
      circle(c, 0, 0, rr);
      c.fillStyle = glossy(c, rr, pal[0], pal[1], pal[2]);
      c.fill();
      if (kind === "bead") {
        circle(c, s * 0.06, s * 0.03, rr * 0.8);
        c.fillStyle = glossy(c, rr * 0.8, pal[0], pal[1], pal[2]);
        c.fill();
      }
      break;
    }
    case "blueberry": {
      const rr = s * 0.066;
      circle(c, 0, 0, rr);
      c.fillStyle = glossy(c, rr, "#7C86C9", "#353A78", "#191B42");
      c.fill();
      circle(c, 0, 0, rr);
      c.fillStyle = "rgba(190,200,255,.18)";
      c.fill();
      c.strokeStyle = "#141633";
      c.lineWidth = s * 0.008;
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        c.beginPath();
        c.moveTo(rr * 0.12, rr * 0.1);
        c.lineTo(rr * 0.12 + Math.cos(a) * rr * 0.28, rr * 0.1 + Math.sin(a) * rr * 0.28);
        c.stroke();
      }
      break;
    }
    case "oreo": {
      c.fillStyle = "#151010";
      blob(c, r, 6, s * 0.08, 0.3);
      c.fill();
      c.fillStyle = "#2E2422";
      blob(c, prng(v * 5 + 1), 6, s * 0.06, 0.3);
      c.fill();
      c.fillStyle = "#F4EFE8";
      c.beginPath();
      c.ellipse(s * 0.02, -s * 0.015, s * 0.03, s * 0.017, 0.4, 0, Math.PI * 2);
      c.fill();
      break;
    }
    case "coconut": {
      c.strokeStyle = "rgba(150,130,120,.45)";
      c.lineWidth = s * 0.006;
      for (let i = 0; i < 3; i++) {
        c.save();
        c.rotate(r() * Math.PI);
        c.translate((r() - 0.5) * s * 0.06, (r() - 0.5) * s * 0.06);
        c.fillStyle = "#FFFFFF";
        c.beginPath();
        c.ellipse(0, 0, s * 0.06, s * 0.02, 0, 0, Math.PI * 2);
        c.fill();
        c.stroke();
        c.restore();
      }
      break;
    }
    case "caramel": {
      for (let i = 0; i < 4; i++) {
        c.save();
        c.translate((r() - 0.5) * s * 0.09, (r() - 0.5) * s * 0.09);
        c.fillStyle = "#9C5418";
        blob(c, r, 5, s * 0.038, 0.3);
        c.fill();
        c.translate(-s * 0.005, -s * 0.006);
        c.fillStyle = i % 2 ? "#E8A040" : "#F2B95E";
        blob(c, r, 5, s * 0.032, 0.3);
        c.fill();
        c.restore();
      }
      break;
    }
    case "nut": {
      c.fillStyle = "#A8743F";
      blob(c, r, 6, s * 0.075, 0.28);
      c.fill();
      c.translate(-s * 0.006, -s * 0.008);
      c.fillStyle = "#EFD5A8";
      blob(c, prng(v * 131 + 7), 6, s * 0.066, 0.28);
      c.fill();
      c.strokeStyle = "rgba(150,100,50,.35)";
      c.lineWidth = s * 0.006;
      c.beginPath();
      c.moveTo(-s * 0.03, -s * 0.01);
      c.lineTo(s * 0.025, s * 0.015);
      c.stroke();
      break;
    }
  }
}

/** Glaze outline: a ring with drips on the outer edge, as a single even-odd path. */
function glazePath(c: Ctx, R: number, seed: number): void {
  const r = prng(seed);
  const drips = Array.from({ length: 10 }, () => ({ a: r() * Math.PI * 2, h: 0.02 + r() * 0.05, w: 0.1 + r() * 0.12 }));
  const outer = (t: number) => {
    let d = 0.86 + 0.012 * Math.sin(9 * t + seed) + 0.008 * Math.sin(17 * t);
    for (const dr of drips) {
      let x = Math.abs(t - dr.a);
      x = Math.min(x, Math.PI * 2 - x);
      d += dr.h * Math.exp(-((x / dr.w) ** 2));
    }
    return Math.min(d, 0.96) * R;
  };
  const inner = (t: number) => (0.4 + 0.015 * Math.sin(6 * t + 1) + 0.01 * Math.sin(11 * t)) * R;
  c.beginPath();
  for (const [fn, dir] of [
    [outer, 1],
    [inner, -1],
  ] as const) {
    for (let i = 0; i <= 180; i++) {
      const t = dir * (i / 180) * Math.PI * 2;
      const tt = ((t % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
      const d = fn(tt);
      if (i === 0) c.moveTo(Math.cos(t) * d, Math.sin(t) * d);
      else c.lineTo(Math.cos(t) * d, Math.sin(t) * d);
    }
    c.closePath();
  }
}

/** The part of the donut that turns: dough, glaze and decor. Drawn once per level. */
export function renderDonut(rec: Recipe, R: number, dpr: number, seed: number): HTMLCanvasElement {
  const size = Math.ceil(R * 2.1 * dpr);
  const cv = document.createElement("canvas");
  cv.width = cv.height = size;
  const c = cv.getContext("2d")!;
  c.scale(dpr, dpr);
  c.translate(R * 1.05, R * 1.05);

  // dough ring
  const dg = c.createRadialGradient(0, 0, R * HOLE, 0, 0, R);
  dg.addColorStop(0, rec.dough[2]);
  dg.addColorStop(0.12, rec.dough[1]);
  dg.addColorStop(0.45, rec.dough[0]);
  dg.addColorStop(0.8, rec.dough[1]);
  dg.addColorStop(1, rec.dough[2]);
  c.fillStyle = dg;
  c.beginPath();
  c.arc(0, 0, R, 0, Math.PI * 2);
  c.arc(0, 0, R * HOLE, 0, Math.PI * 2, true);
  c.fill();
  // a few pores in the dough
  const r = prng(seed + 11);
  c.fillStyle = "rgba(120,70,20,.12)";
  for (let i = 0; i < 60; i++) {
    const a = r() * Math.PI * 2;
    const d = (r() < 0.5 ? 0.3 + r() * 0.1 : 0.88 + r() * 0.1) * R;
    circle(c, Math.cos(a) * d, Math.sin(a) * d, R * (0.006 + r() * 0.008));
    c.fill();
  }

  // glaze
  glazePath(c, R, seed);
  const gg = c.createRadialGradient(0, 0, R * 0.38, 0, 0, R * 0.95);
  gg.addColorStop(0, rec.glaze[2]);
  gg.addColorStop(0.22, rec.glaze[0]);
  gg.addColorStop(0.5, rec.glaze[1]);
  gg.addColorStop(0.78, rec.glaze[0]);
  gg.addColorStop(1, rec.glaze[2]);
  c.fillStyle = gg;
  c.fill("evenodd");
  c.strokeStyle = rec.glaze[2];
  c.lineWidth = R * 0.012;
  c.stroke();

  // decor, clipped to the glaze
  c.save();
  glazePath(c, R, seed);
  c.clip("evenodd");
  const at = (min: number, max: number): [number, number] => {
    const a = r() * Math.PI * 2;
    const d = (min + r() * (max - min)) * R;
    return [Math.cos(a) * d, Math.sin(a) * d];
  };
  if (rec.decor === "nonpareils") {
    for (let i = 0; i < 260; i++) {
      const [x, y] = at(0.42, 0.9);
      circle(c, x, y, R * 0.011);
      c.fillStyle = "#FFFFFF";
      c.fill();
    }
  } else if (rec.decor === "coconut") {
    c.strokeStyle = "rgba(170,150,150,.35)";
    c.lineWidth = R * 0.003;
    for (let i = 0; i < 420; i++) {
      const [x, y] = at(0.4, 0.92);
      c.save();
      c.translate(x, y);
      c.rotate(r() * Math.PI);
      c.fillStyle = "#FFFFFF";
      c.beginPath();
      c.ellipse(0, 0, R * 0.022, R * 0.007, 0, 0, Math.PI * 2);
      c.fill();
      c.stroke();
      c.restore();
    }
  } else if (rec.decor === "crumbs") {
    for (let i = 0; i < 70; i++) {
      const [x, y] = at(0.42, 0.9);
      c.save();
      c.translate(x, y);
      c.fillStyle = "#231B1A";
      blob(c, r, 5, R * (0.01 + r() * 0.018), 0.35);
      c.fill();
      c.restore();
    }
  } else if (rec.decor === "sprinkles") {
    for (let i = 0; i < 26; i++) {
      const [x, y] = at(0.45, 0.85);
      c.save();
      c.translate(x, y);
      c.rotate(r() * Math.PI);
      c.scale(0.55, 0.55);
      drawPiece(c, "sprinkle", i, R);
      c.restore();
    }
  } else if (rec.decor === "drizzle") {
    c.strokeStyle = "rgba(255,248,240,.95)";
    c.lineWidth = R * 0.018;
    c.lineCap = "round";
    c.beginPath();
    for (let i = 0; i <= 44; i++) {
      const a = (i / 44) * Math.PI * 2;
      const d = (i % 2 ? 0.82 : 0.48) * R;
      if (i === 0) c.moveTo(Math.cos(a) * d, Math.sin(a) * d);
      else c.lineTo(Math.cos(a) * d, Math.sin(a) * d);
    }
    c.stroke();
  }
  c.restore();
  return cv;
}

/** Plate with the donut's shadow on it. Doesn't turn. */
export function renderPlate(R: number, dpr: number): HTMLCanvasElement {
  const half = R * (PLATE + 0.25);
  const cv = document.createElement("canvas");
  cv.width = cv.height = Math.ceil(half * 2 * dpr);
  const c = cv.getContext("2d")!;
  c.scale(dpr, dpr);
  c.translate(half, half);
  const P = R * PLATE;
  c.save();
  c.shadowColor = "rgba(160,80,60,.22)";
  c.shadowBlur = R * 0.16;
  c.shadowOffsetY = R * 0.06;
  circle(c, 0, 0, P);
  c.fillStyle = "#FFFDFB";
  c.fill();
  c.restore();
  const pg = c.createRadialGradient(-P * 0.2, -P * 0.25, P * 0.2, 0, 0, P);
  pg.addColorStop(0, "#FFFFFF");
  pg.addColorStop(0.75, "#FCF6F1");
  pg.addColorStop(0.86, "#F1E5DC");
  pg.addColorStop(0.9, "#FFFFFF");
  pg.addColorStop(1, "#EFE2D8");
  c.fillStyle = pg;
  circle(c, 0, 0, P);
  c.fill();
  // donut shadow
  const sg = c.createRadialGradient(R * 0.05, R * 0.08, R * 0.6, R * 0.05, R * 0.08, R * 1.12);
  sg.addColorStop(0, "rgba(110,55,25,.32)");
  sg.addColorStop(1, "rgba(110,55,25,0)");
  c.fillStyle = sg;
  circle(c, R * 0.05, R * 0.08, R * 1.12);
  c.fill();
  return cv;
}

/** Light that stays put while the donut turns: shading, gloss and (for Дон лимон) eyes. */
export function drawLight(c: Ctx, R: number, rec: Recipe, look: { x: number; y: number }): void {
  const lg = c.createLinearGradient(-R, -R, R, R);
  lg.addColorStop(0, "rgba(255,255,255,.16)");
  lg.addColorStop(0.5, "rgba(255,255,255,0)");
  lg.addColorStop(1, "rgba(70,30,5,.2)");
  c.fillStyle = lg;
  c.beginPath();
  c.arc(0, 0, R, 0, Math.PI * 2);
  c.arc(0, 0, R * HOLE, 0, Math.PI * 2, true);
  c.fill();
  c.lineCap = "round";
  c.strokeStyle = "rgba(255,255,255,.5)";
  c.lineWidth = R * 0.05;
  c.beginPath();
  c.arc(0, 0, R * 0.7, Math.PI * 1.13, Math.PI * 1.36);
  c.stroke();
  c.strokeStyle = "rgba(255,255,255,.32)";
  c.lineWidth = R * 0.03;
  c.beginPath();
  c.arc(0, 0, R * 0.7, Math.PI * 1.42, Math.PI * 1.5);
  c.stroke();
  c.strokeStyle = "rgba(255,255,255,.25)";
  c.lineWidth = R * 0.02;
  c.beginPath();
  c.arc(0, 0, R * 0.5, Math.PI * 0.95, Math.PI * 1.15);
  c.stroke();

  if (rec.decor === "eyes") {
    for (const sx of [-1, 1]) {
      const ex = sx * R * 0.17;
      const ey = -R * 0.62;
      const er = R * 0.15;
      c.fillStyle = "rgba(0,0,0,.18)";
      circle(c, ex, ey + R * 0.02, er);
      c.fill();
      circle(c, ex, ey, er);
      c.fillStyle = glossy(c, er, "#FFFFFF", "#FFFFFF", "#E6E6EE");
      c.fill();
      const dx = look.x - ex;
      const dy = look.y - ey;
      const d = Math.hypot(dx, dy) || 1;
      const px = ex + (dx / d) * er * 0.42;
      const py = ey + (dy / d) * er * 0.42;
      circle(c, px, py, er * 0.5);
      c.fillStyle = "#1E1410";
      c.fill();
      circle(c, px - er * 0.16, py - er * 0.18, er * 0.14);
      c.fillStyle = "#FFFFFF";
      c.fill();
    }
  }
}
