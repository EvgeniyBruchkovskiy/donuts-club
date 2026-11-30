import type { AdminOrder } from "../../../functions/src/api/contract";
import { adminApi } from "./api";
import { at, type AKey } from "./i18n";
import { onTodayOrders, refreshNow } from "./orderAlert";
import { $, esc, fail, kyivToday, money, timeShort, toast } from "./ui";

const STATUSES = ["pending", "sent", "accepted", "ready", "done", "rejected", "failed"] as const;
let stopFeed: (() => void) | null = null;
let day = "";
let status = "";

function card(o: AdminOrder): string {
  const where = o.tableName ? `🪑 ${esc(o.tableName)}` : o.type === "takeaway" ? `🥡 ${esc(at("takeaway"))}` : `🍽 ${esc(at("here"))}`;
  const retry = o.status === "failed" && o.nextAttemptAt ? ` · ${esc(at("retrying", { t: timeShort(String(o.nextAttemptAt)) }))}` : "";
  return `<li class="o-card st-${o.status}">
    <header><b class="o-code">#${esc(o.code)}</b><span class="o-time">${timeShort(o.createdAt)}</span><span class="pill pill-${o.status}">${esc(at(`st_${o.status}` as AKey))}</span></header>
    <p class="o-where">${where} · <a href="tel:+${esc(o.phone)}">+${esc(o.phone)}</a>${o.name ? ` · ${esc(o.name)}` : ""}${o.posterOrderId ? ` · Poster #${o.posterOrderId}` : ""}${retry}</p>
    <ul class="o-lines">${o.lines.map((l) => `<li><span>${esc(l.name)}${l.count > 1 ? ` ×${l.count}` : ""}</span><span>${money(l.unitPrice * l.count)}</span></li>`).join("")}</ul>
    ${o.comment ? `<p class="o-comment">💬 ${esc(o.comment)}</p>` : ""}
    ${o.lastError && o.status === "failed" ? `<p class="o-err">${esc(o.lastError)}</p>` : ""}
    <footer><span>${esc(at("total"))}: <b>${money(o.total)}</b>${o.payment.method === "online" && o.payment.paid ? " · 💳" : ""}</span>
      ${o.status === "sent" || o.status === "accepted" ? `<button type="button" class="btn btn-sm btn-primary" data-ready="${esc(o.id)}">${esc(at("mark_ready"))}</button>` : ""}
      ${o.status === "failed" && !o.nextAttemptAt ? `<button type="button" class="btn btn-sm" data-resend="${esc(o.id)}">${esc(at("resend"))}</button>` : ""}
    </footer>
  </li>`;
}

function render(list: HTMLElement, orders: AdminOrder[]): void {
  list.innerHTML = orders.length ? orders.map(card).join("") : `<li class="m-empty">${esc(at("no_orders"))}</li>`;
}

/** Today's feed follows the shared poll (the one that rings for new orders); other days and filters are fetched. */
async function load(list: HTMLElement): Promise<void> {
  if (day === kyivToday() && !status) return refreshNow();
  try {
    render(list, await adminApi.orders(day, status || undefined));
  } catch (e) {
    fail(e);
  }
}

export function showOrders(root: HTMLElement): void {
  day ||= kyivToday();
  root.innerHTML = `
    <div class="m-bar">
      <label class="f-inline">${esc(at("orders_day"))} <input type="date" class="input" id="oDay" value="${day}" max="${kyivToday()}"></label>
      <select class="input" id="oStatus"><option value="">${esc(at("status_all"))}</option>${STATUSES.map((s) => `<option value="${s}" ${s === status ? "selected" : ""}>${esc(at(`st_${s}` as AKey))}</option>`).join("")}</select>
    </div>
    <p class="m-hint">${esc(at("orders_note"))}</p>
    <ul class="o-list" id="oList"><li class="skel-list"><span class="sk"></span><span class="sk"></span></li></ul>`;
  const list = $("#oList", root);
  $("#oDay", root).addEventListener("change", (e) => {
    day = (e.target as HTMLInputElement).value || kyivToday();
    void load(list);
  });
  $("#oStatus", root).addEventListener("change", (e) => {
    status = (e.target as HTMLSelectElement).value;
    void load(list);
  });
  list.addEventListener("click", async (e) => {
    const t = e.target as HTMLElement;
    const ready = t.closest<HTMLButtonElement>("[data-ready]");
    const resend = t.closest<HTMLButtonElement>("[data-resend]");
    if (!ready && !resend) return;
    (ready ?? resend)!.disabled = true;
    try {
      if (ready) await adminApi.ready(ready.dataset.ready!);
      else await adminApi.resend(resend!.dataset.resend!);
      toast(at("saved"));
    } catch (err) {
      fail(err);
    }
    void load(list);
  });
  stopFeed?.();
  stopFeed = onTodayOrders((orders) => {
    if (!document.body.contains(list)) return stopFeed?.();
    if (day !== kyivToday()) return;
    render(list, status ? orders.filter((o) => o.status === status) : orders);
  });
  void load(list);
}
