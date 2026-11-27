import "../styles/main.css";
import "../styles/account.css";
import "../styles/game.css";
import { initAnalytics, track } from "../lib/analytics";
import { DONUTS, LAND, drawLight, drawPiece, renderDonut, renderPlate } from "./donuts";
import type { Bonus, ClaimStatus, View } from "./bonus";
import { Game } from "./logic";

initAnalytics();

const BEST_KEY = "glaze.best";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const stage = $("stage");
const canvas = $<HTMLCanvasElement>("board");
const ctx = canvas.getContext("2d")!;
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

const game = new Game();
let best = Number(localStorage.getItem(BEST_KEY) ?? 0) || 0;

// Layout in CSS pixels, recomputed on resize.
let W = 0;
let H = 0;
let cx = 0;
let cy = 0;
let R = 0;
let dpr = 1;
let donutImg: HTMLCanvasElement | null = null;
let donutFor = "";
let plateImg: HTMLCanvasElement | null = null;

type Body = { x: number; y: number; vx: number; vy: number; rot: number; vr: number; v: number; life: number };
/** The piece in flight (0…1 progress). */
let flying: { p: number; v: number } | null = null;
let bounce: Body | null = null;
let crumbs: (Body & { color: string; size: number })[] = [];
let floats: { x: number; y: number; t: number; text: string }[] = [];
let nextV = 1;
let shake = 0;
let squish = 0;
let celebrate = 0;
let flash = 0;

function resize(): void {
  const r = stage.getBoundingClientRect();
  if (r.width < 1 || r.height < 1) return; // hidden tab or not laid out yet
  dpr = Math.min(devicePixelRatio || 1, 2);
  W = r.width;
  H = r.height;
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  R = Math.min(W * 0.34, H * 0.22);
  cx = W / 2;
  cy = Math.max(H * 0.44, R * 1.45 + 120);
  plateImg = renderPlate(R, dpr);
  donutFor = "";
}

function donutBitmap(): HTMLCanvasElement {
  const key = `${game.lvl.n}:${R}`;
  if (!donutImg || donutFor !== key) {
    donutImg = renderDonut(game.lvl.donut, R, dpr, game.lvl.n * 97);
    donutFor = key;
  }
  return donutImg;
}

// ---------- drawing ----------

/** Rotation of a piece around itself, so a pile doesn't look stamped. */
const spinOf = (v: number) => v * 2.39996;
const launchY = () => Math.min(H - 70, cy + R * 2.3);
const hitY = () => cy + R * LAND;

function piece(x: number, y: number, rot: number, v: number, scale = 1): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  if (scale !== 1) ctx.scale(scale, scale);
  drawPiece(ctx, game.lvl.donut.piece, v, R);
  ctx.restore();
}

function draw(): void {
  if (!R) return;
  ctx.clearRect(0, 0, W, H);
  ctx.save();
  if (shake > 0 && !reduceMotion) ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);

  if (plateImg) {
    const s = plateImg.width / dpr;
    ctx.drawImage(plateImg, cx - s / 2, cy - s / 2, s, s);
  }

  ctx.save();
  ctx.translate(cx, cy);
  const k = 1 + squish * 0.035 + Math.sin(celebrate * Math.PI) * 0.08;
  ctx.scale(k, k);
  ctx.save();
  ctx.rotate(game.rot);
  const img = donutBitmap();
  const s = img.width / dpr;
  ctx.drawImage(img, -s / 2, -s / 2, s, s);
  for (const p of game.stuck) {
    ctx.save();
    ctx.rotate(p.a);
    ctx.translate(R * LAND, 0);
    ctx.rotate(spinOf(p.color));
    drawPiece(ctx, game.lvl.donut.piece, p.color, R);
    ctx.restore();
  }
  ctx.restore();
  const look = flying ? { x: 0, y: launchY() + (hitY() - launchY()) * flying.p - cy } : { x: 0, y: launchY() - cy };
  drawLight(ctx, R, game.lvl.donut, look);
  if (flash > 0) {
    ctx.fillStyle = `rgba(255,70,100,${flash * 0.25})`;
    ctx.beginPath();
    ctx.arc(0, 0, R, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  ctx.restore();

  // launcher
  if (game.phase === "playing" || game.phase === "ready") {
    const ly = launchY();
    ctx.fillStyle = "rgba(255,255,255,.75)";
    ctx.strokeStyle = "rgba(255,111,166,.35)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, ly, R * 0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = "rgba(255,111,166,.28)";
    ctx.setLineDash([3, 8]);
    ctx.lineCap = "round";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx, cy + R * 1.38);
    ctx.lineTo(cx, ly - R * 0.28);
    ctx.stroke();
    ctx.setLineDash([]);
    if (!flying && game.left > 0) piece(cx, ly, spinOf(nextV), nextV, 1.35);
  }
  if (flying) {
    const y = launchY() + (hitY() - launchY()) * flying.p;
    piece(cx, y, spinOf(flying.v), flying.v, 1.35 - 0.35 * flying.p);
  }
  if (bounce) piece(bounce.x, bounce.y, bounce.rot, bounce.v);
  for (const c of crumbs) {
    ctx.globalAlpha = Math.max(0, c.life);
    ctx.fillStyle = c.color;
    ctx.beginPath();
    ctx.arc(c.x, c.y, c.size, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.textAlign = "center";
  ctx.font = `700 ${Math.round(R * 0.2)}px Fredoka, sans-serif`;
  for (const f of floats) {
    ctx.globalAlpha = Math.max(0, 1 - f.t);
    ctx.fillStyle = "#FF4E93";
    ctx.fillText(f.text, f.x, f.y - f.t * R * 0.5);
  }
  ctx.globalAlpha = 1;
}

// ---------- loop ----------

let last = performance.now();
function frame(now: number): void {
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  game.tick(dt);
  if (celebrate > 0) {
    game.rot += dt * 9 * celebrate;
    celebrate = Math.max(0, celebrate - dt * 0.9);
  }
  if (flying) {
    flying.p += dt / 0.11;
    if (flying.p >= 1) landed();
  }
  if (bounce) {
    bounce.vy += 2400 * dt;
    bounce.x += bounce.vx * dt;
    bounce.y += bounce.vy * dt;
    bounce.rot += bounce.vr * dt;
    if (bounce.y > H + 60) bounce = null;
  }
  for (const c of crumbs) {
    c.vy += 900 * dt;
    c.x += c.vx * dt;
    c.y += c.vy * dt;
    c.life -= dt * 1.8;
  }
  crumbs = crumbs.filter((c) => c.life > 0);
  for (const f of floats) f.t += dt * 1.6;
  floats = floats.filter((f) => f.t < 1);
  shake = Math.max(0, shake - dt * 50);
  squish = Math.max(0, squish - dt * 6);
  flash = Math.max(0, flash - dt * 2.5);
  draw();
  requestAnimationFrame(frame);
}

function puff(x: number, y: number, n: number, colors: string[]): void {
  if (reduceMotion) return;
  for (let i = 0; i < n; i++) {
    const a = Math.PI + Math.random() * Math.PI;
    const sp = 120 + Math.random() * 260;
    crumbs.push({
      x,
      y,
      vx: Math.cos(a) * sp * 0.8,
      vy: -Math.sin(a) * sp * 0.5 + 60,
      rot: 0,
      vr: 0,
      v: 0,
      life: 0.7 + Math.random() * 0.4,
      color: colors[i % colors.length],
      size: R * (0.012 + Math.random() * 0.02),
    });
  }
}

function landed(): void {
  const v = flying!.v;
  flying = null;
  const res = game.land(v);
  nextV++;
  hud();
  const g = game.lvl.donut.glaze;
  if (res === "hit") {
    bounce = { x: cx, y: hitY(), vx: (Math.random() < 0.5 ? -1 : 1) * 280, vy: 380, rot: spinOf(v), vr: 16, v, life: 1 };
    shake = 16;
    flash = 1;
    navigator.vibrate?.(140);
    setTimeout(gameOver, 850);
  } else if (res === "stuck" || res === "levelDone") {
    squish = 1;
    puff(cx, hitY(), 10, [g[0], g[1], "#FFFFFF"]);
    floats.push({ x: cx + R * 0.35, y: hitY(), t: 0, text: "+1" });
    navigator.vibrate?.(12);
    if (res === "levelDone") {
      celebrate = 1;
      puff(cx, cy - R * 0.2, 40, ["#FF6FA6", "#FFC93C", "#57D4B6", "#63BFFF", "#B98CFF", "#FFFFFF"]);
      track("game_level", { level: game.lvl.n, donut: game.lvl.donut.name });
      setTimeout(levelDone, 900);
    }
  }
}

function levelDone(): void {
  const d = game.lvl.donut;
  winBonus(game.lvl.n);
  $<HTMLImageElement>("winPhoto").src = d.photo;
  $<HTMLImageElement>("winPhoto").alt = d.name;
  $("winName").textContent = `«${d.name}»`;
  $("winScore").textContent = `${game.score}`;
  showCard("win");
}

function nextLevel(): void {
  showCard(null);
  game.start(game.lvl.n + 1);
  hud();
}

function gameOver(): void {
  const newBest = game.score > best;
  if (newBest) {
    best = game.score;
    localStorage.setItem(BEST_KEY, String(best));
  }
  track("game_over", { score: game.score, level: game.lvl.n });
  const d = game.lvl.donut;
  $<HTMLImageElement>("overPhoto").src = d.photo;
  $<HTMLImageElement>("overPhoto").alt = d.name;
  $("overScore").textContent = String(game.score);
  $("overLevel").textContent = `Рівень ${game.lvl.n} · «${d.name}»`;
  $("overBest").textContent = newBest ? "Новий рекорд!" : `Рекорд: ${best}`;
  showCard("over");
}

// ---------- UI ----------

function hud(): void {
  const d = game.lvl.donut;
  $("hudLevel").textContent = `Рівень ${game.lvl.n}`;
  $("hudName").textContent = d.name;
  $("hudScore").textContent = String(game.score);
  $("hint").textContent = `Торкнись, щоб кинути ${d.throwName}`;
  const done = game.lvl.throws - game.left;
  $("hudBar").style.setProperty("--p", `${(done / game.lvl.throws) * 100}%`);
  $("hudLeft").textContent = `${done}/${game.lvl.throws}`;
}

function showCard(id: "start" | "over" | "win" | null): void {
  for (const el of document.querySelectorAll<HTMLElement>(".gm-card")) el.hidden = el.dataset.card !== id;
  stage.classList.toggle("gm-dim", id !== null);
  if (id) document.querySelector<HTMLButtonElement>(`[data-card="${id}"] button`)?.focus();
}

function play(): void {
  showCard(null);
  void bonus?.roundStarted();
  bounce = null;
  crumbs = [];
  // Dev only: /game?level=5 jumps straight to a level to check how its donut looks.
  const from = import.meta.env.DEV ? Number(new URLSearchParams(location.search).get("level")) || 1 : 1;
  game.start(1);
  if (from > 1) game.start(from);
  hud();
  track("game_start");
}

function throwPiece(): void {
  if (game.phase !== "playing" || flying || game.left <= 0) return;
  flying = { p: 0, v: nextV };
}

stage.addEventListener("pointerdown", (e) => {
  if ((e.target as Element).closest(".gm-card")) return;
  e.preventDefault();
  throwPiece();
});
addEventListener("keydown", (e) => {
  if ((e.code === "Space" || e.code === "Enter") && game.phase === "playing") {
    e.preventDefault();
    throwPiece();
  }
});
$("playBtn").addEventListener("click", play);
$("againBtn").addEventListener("click", play);
$("nextBtn").addEventListener("click", nextLevel);
// The stage can change size without a window resize (tab opened in the background, zoom,
// browser chrome), and a stale canvas gets stretched into an oval — so watch the stage itself.
new ResizeObserver(resize).observe(stage);
addEventListener("resize", resize);

// ---------- bonuses ----------

/** Guests are invited to join at this level (the usual bonus level; the real one comes from the server). */
const GUEST_PROMPT_LEVEL = 3;
const ACCOUNT_URL = "/account?from=game";
let bonus: Bonus | null = null;

function levels(n: number): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return `${n} рівень`;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return `${n} рівні`;
  return `${n} рівнів`;
}

/** Fills a bonus line: text, an optional link, and a look ("gift", "ok", "muted"). */
function setLine(id: string, look: "gift" | "ok" | "muted" | null, text = "", link?: { href: string; text: string }): void {
  const el = $(id);
  el.hidden = look === null;
  el.className = `gm-bonus${look ? ` is-${look}` : ""}`;
  el.replaceChildren(document.createTextNode(text));
  if (link) {
    const a = document.createElement("a");
    a.href = link.href;
    a.textContent = link.text;
    el.append(" ", a);
  }
}

const noVisitText = (days: number) => `Бонуси за гру — для гостей, які були в нас за останні ${days} днів. Зазирай на каву — і грай на бонуси!`;

function startBonus(v: View): void {
  if (v.kind === "guest") setLine("startBonus", "gift", "Бонуси за гру — для членів клубу, які заходять до нас.", { href: ACCOUNT_URL, text: "Увійти →" });
  else if (v.kind === "ready") setLine("startBonus", "gift", `Пройди ${levels(v.level)} — і отримаєш ${v.amountUah} ₴ бонусів на картку.`);
  else if (v.kind === "doneToday") setLine("startBonus", "ok", "Сьогоднішній бонус уже твій. Завтра — ще!");
  else if (v.kind === "capped") setLine("startBonus", "muted", "Бонуси за гру цього місяця вже зібрано.");
  else if (v.kind === "notMember") setLine("startBonus", "muted", "Бонуси за гру — для членів клубу, які заходять до нас.", { href: ACCOUNT_URL, text: "Приєднатися →" });
  else if (v.kind === "noVisit") setLine("startBonus", "muted", noVisitText(v.visitDays));
  else setLine("startBonus", null);
}

function claimLine(id: string, r: { status: ClaimStatus | "error"; amountUah: number; balanceUah?: number; message?: string }): void {
  track("game_bonus", { status: r.status });
  if (r.status === "awarded") setLine(id, "ok", `+${r.amountUah} ₴ бонусів на твою картку!${r.balanceUah !== undefined ? ` Тепер там ${r.balanceUah.toLocaleString("uk-UA")} ₴.` : ""}`);
  else if (r.status === "already") setLine(id, "ok", "Сьогоднішній бонус уже нараховано. Завтра — ще!");
  else if (r.status === "capped") setLine(id, "muted", "Цього місяця ліміт бонусів за гру вичерпано.");
  else if (r.status === "notMember") setLine(id, "muted", "Бонуси за гру — для членів клубу, які заходять до нас.", { href: ACCOUNT_URL, text: "Приєднатися →" });
  else if (r.status === "noVisit") setLine(id, "muted", noVisitText(bonus?.state?.visitDays ?? 30));
  else if (r.status === "pending") setLine(id, "muted", "Нараховуємо бонус — перевір картку трохи згодом.");
  else setLine(id, "muted", r.message ?? "Не вдалося нарахувати бонус.");
}

function winBonus(level: number): void {
  if (bonus?.earnsAt(level)) {
    setLine("winBonus", "gift", "Нараховуємо бонус…");
    void bonus.claim(level).then((r) => claimLine("winBonus", r));
  } else if (!bonus?.user && level === GUEST_PROMPT_LEVEL) {
    setLine("winBonus", "gift", "Члени клубу, які заходять до нас, отримують за це бонуси.", { href: ACCOUNT_URL, text: "Увійти →" });
  } else {
    setLine("winBonus", null);
  }
}

// Firebase loads after the game is already on screen.
void import("./bonus").then(({ Bonus }) => {
  bonus = new Bonus(startBonus);
  bonus.init();
});

// The start screen shows the first few donuts that are coming.
$("startPhotos").replaceChildren(
  ...DONUTS.slice(0, 3).map((d) => {
    const img = new Image();
    img.src = d.photo;
    img.alt = d.name;
    img.decoding = "async";
    return img;
  }),
);
$("startBest").textContent = best ? `Твій рекорд: ${best}` : "";
resize();
hud();
showCard("start");
requestAnimationFrame(frame);
