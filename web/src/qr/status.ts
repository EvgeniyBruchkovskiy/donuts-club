import type { PublicOrder } from "../../../functions/src/api/contract";
import { api, ApiFailure } from "./api";
import { esc, money, storage, vibrate } from "./format";
import { t } from "./i18n";
import { goMenu } from "./nav";
import { LAST_KEY, state, type LastOrder } from "./state";
import { bumpCart } from "./ui";

const FINAL = new Set(["done", "rejected"]);
let timer = 0;
let watching = "";
let lastStatus = "";

function step(order: PublicOrder): number {
  if (order.status === "ready" || order.status === "done") return 3;
  if (order.status === "accepted") return 2;
  return 1;
}

function chime(): void {
  vibrate([120, 60, 120]);
  try {
    const ctx = new AudioContext();
    const play = (freq: number, at: number) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, ctx.currentTime + at);
      g.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + at + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + at + 0.35);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + at);
      o.stop(ctx.currentTime + at + 0.4);
    };
    play(880, 0);
    play(1320, 0.18);
  } catch {
    /* no audio */
  }
}

function view(o: PublicOrder): string {
  const steps = [t("st_sent"), t("st_accepted"), t("st_ready")];
  const s = step(o);
  const problem = o.status === "rejected" || o.status === "failed";
  const awaitingPay = o.status === "pending" && o.payment.method === "online" && !o.payment.paid;
  const note =
    o.status === "rejected"
      ? t("st_rejected_note")
      : o.status === "failed"
        ? o.retrying
          ? t("st_retrying")
          : t("st_failed_note")
        : awaitingPay
          ? t("st_pending_pay")
          : s === 3
            ? t("st_ready_note")
            : s === 2
              ? t("st_accepted_note")
              : t("st_sent_note");
  const title = o.status === "rejected" ? t("st_rejected") : o.status === "failed" && !o.retrying ? t("st_failed") : steps[s - 1];

  return `<section class="status ${problem ? "is-problem" : ""} ${s === 3 ? "is-ready" : ""}" aria-labelledby="stTitle">
    <p class="status-code"><span>${esc(t("show_code"))}</span><b>#${esc(o.code)}</b></p>
    <h1 class="status-title" id="stTitle" aria-live="polite">${esc(title)}</h1>
    <p class="status-note">${esc(note)}</p>
    ${
      problem
        ? ""
        : `<ol class="timeline" aria-label="${esc(t("order"))}">${steps
            .map((label, i) => `<li class="${i + 1 < s ? "is-done" : i + 1 === s ? "is-now" : ""}" ${i + 1 === s ? 'aria-current="step"' : ""}><span class="tl-dot" aria-hidden="true"></span><span>${esc(label)}</span></li>`)
            .join("")}</ol>`
    }
    ${awaitingPay && o.payment.pageUrl ? `<a class="btn-primary btn-wide" href="${esc(o.payment.pageUrl)}">${esc(t("pay_continue"))}</a>` : ""}
    <div class="receipt">
      <p class="receipt-where">${o.tableName ? `🪑 ${esc(o.tableName)}` : o.type === "takeaway" ? `🥡 ${esc(t("takeaway"))}` : `🍽 ${esc(t("here"))}`}</p>
      <ul>${o.lines.map((l) => `<li><span>${esc(l.name)}${l.count > 1 ? ` <i>×${l.count}</i>` : ""}</span><span>${money(l.unitPrice * l.count)}</span></li>`).join("")}</ul>
      <p class="receipt-total"><span>${esc(t("total"))}</span><b>${money(o.total)}</b></p>
    </div>
    <div class="status-actions">
      ${problem ? `<button type="button" class="btn-ghost btn-wide" data-repeat>${esc(t("repeat"))}</button>` : ""}
      <button type="button" class="btn-primary btn-wide" data-more>${esc(t("order_more"))}</button>
    </div>
  </section>`;
}

async function tick(id: string): Promise<void> {
  if (watching !== id) return;
  try {
    const o = await api.order(id);
    if (watching !== id) return;
    const root = document.getElementById("menu")!;
    const ready = o.status === "ready" || o.status === "done";
    if (lastStatus && lastStatus !== o.status && ready && lastStatus !== "ready") chime();
    lastStatus = o.status;
    root.innerHTML = view(o);
    if (!FINAL.has(o.status) && !(o.status === "failed" && !o.retrying)) schedule(id);
  } catch (err) {
    if (err instanceof ApiFailure && err.status === 404) {
      document.getElementById("menu")!.innerHTML = `<div class="load-failed"><p>${esc(t("err_generic"))}</p><button type="button" class="btn-primary" data-more>${esc(t("back_to_menu"))}</button></div>`;
      return;
    }
    schedule(id);
  }
}

function schedule(id: string): void {
  clearTimeout(timer);
  timer = window.setTimeout(() => (document.hidden ? schedule(id) : void tick(id)), 4000);
}

export async function showStatus(id: string): Promise<void> {
  document.body.classList.add("is-status");
  document.getElementById("tabs")!.hidden = true;
  document.getElementById("cartbar")!.hidden = true;
  if (watching !== id) {
    watching = id;
    lastStatus = "";
    document.getElementById("menu")!.innerHTML = `<div class="status-skel" aria-busy="true"><span class="sk sk-title"></span><span class="sk sk-line"></span><span class="sk sk-card"></span></div>`;
  }
  await tick(id);
}

document.addEventListener("click", (e) => {
  const el = e.target as HTMLElement;
  if (!document.body.classList.contains("is-status")) return;
  if (el.closest("[data-more]")) {
    watching = "";
    clearTimeout(timer);
    goMenu();
  } else if (el.closest("[data-repeat]")) {
    const last = storage.get<LastOrder | null>(LAST_KEY, null);
    last?.lines.forEach((l) => state.cart.add(l));
    watching = "";
    clearTimeout(timer);
    goMenu();
    bumpCart();
  }
});

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && watching) void tick(watching);
});
