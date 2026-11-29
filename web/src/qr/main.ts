import "./qr.css";
import type { PublicItem, PublicSection } from "../../../functions/src/api/contract";
import { openState } from "../../../functions/src/menu/time";
import { api, ApiFailure } from "./api";
import { openCart } from "./checkout";
import { esc, money, storage } from "./format";
import { dayName, initLang, LANG_LABEL, LANGS, lang, pick, setLang, t, type Lang } from "./i18n";
import { openProduct } from "./product";
import { closeSheet, isSheetOpen } from "./sheet";
import { onNavigate } from "./nav";
import { LAST_KEY, quickAdd, state, visibleSections, type LastOrder } from "./state";
import { showStatus } from "./status";
import { badgesHtml, bumpCart, photoHtml, renderCartBar, toast } from "./ui";

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;

function route(): { kind: "menu"; table?: string } | { kind: "order"; id: string } {
  const p = location.pathname;
  const order = /^\/order\/([\w-]+)/.exec(p);
  if (order) return { kind: "order", id: order[1] };
  const table = /^\/t\/([\w-]+)/.exec(p);
  return { kind: "menu", ...(table ? { table: table[1] } : {}) };
}

function applyAccent(hex: string): void {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  document.documentElement.style.setProperty("--accent", hex);
  document.documentElement.style.setProperty("--on-accent", lum > 0.45 ? "#1d1d1f" : "#ffffff");
}

function statusLine(): { text: string; open: boolean } {
  const s = openState(state.menu!.settings.hours, new Date());
  if (s.open) return { text: t("open_until", { t: s.until! }), open: true };
  if (s.opensAt && s.nextDay) return { text: t("closed_day", { day: dayName(s.nextDay), t: s.opensAt }), open: false };
  if (s.opensAt) return { text: t("closed_today", { t: s.opensAt }), open: false };
  return { text: t("closed"), open: false };
}

function renderHeader(): void {
  const m = state.menu!;
  const st = statusLine();
  $("#brandName").innerHTML = `${esc(m.settings.name)}${m.table ? ` <span class="table-chip">${esc(m.table.name)}</span>` : ""}`;
  const logo = $<HTMLImageElement>("#brandLogo");
  if (m.settings.logoUrl) {
    logo.src = m.settings.logoUrl;
    logo.hidden = false;
  }
  $("#brandStatus").innerHTML = `<span class="dot ${st.open ? "is-open" : ""}" aria-hidden="true"></span><span class="status-text">${esc(st.text)}</span>`;
  $("#langBtn").textContent = LANG_LABEL[lang()];
  $("#searchBtn").setAttribute("aria-label", t("search"));
  $<HTMLInputElement>("#searchInput").placeholder = t("search_ph");
  $("#searchClose").setAttribute("aria-label", t("close"));
}

function notices(): string {
  const m = state.menu!;
  const out: string[] = [];
  if (!m.settings.ordersEnabled) out.push(t("orders_off_note"));
  else if (!statusLine().open) out.push(t("closed_note"));
  const greeting = pick(m.settings.texts.greeting);
  return (greeting ? `<p class="greeting">${esc(greeting)}</p>` : "") + out.map((n) => `<p class="notice">${esc(n)}</p>`).join("");
}

function repeatCard(): string {
  const last = storage.get<LastOrder | null>(LAST_KEY, null);
  if (!last || state.cart.lines.length || state.query) return "";
  const names = last.lines
    .map((l) => {
      const found = visibleSections().flatMap((s) => s.items).find((i) => i.id === l.productId);
      return found && !found.soldOut ? `${pick(found.name)}${l.count > 1 ? ` ×${l.count}` : ""}` : null;
    })
    .filter(Boolean);
  if (!names.length) return "";
  return `<button type="button" class="repeat" id="repeatLast"><span class="repeat-k">${esc(t("repeat_last"))}</span><span class="repeat-v">${esc(names.join(", "))}</span><span class="repeat-go" aria-hidden="true">↻</span></button>`;
}

function matches(item: PublicItem, q: string): boolean {
  if (!q) return true;
  const hay = [item.name.uk, pick(item.name), pick(item.description), item.description?.uk ?? ""].join(" ").toLowerCase();
  return q
    .toLowerCase()
    .split(/\s+/)
    .every((w) => hay.includes(w));
}

function cardHtml(item: PublicItem, icon?: string): string {
  const name = pick(item.name);
  const desc = pick(item.description);
  const price = item.variants.length > 1 ? t("from", { p: money(item.price) }) : money(item.price);
  return `<article class="card ${item.soldOut ? "is-out" : ""}" data-id="${item.id}">
    <button type="button" class="card-hit" data-open="${item.id}" aria-label="${esc(`${name}, ${price}${item.soldOut ? `, ${t("sold_out")}` : ""}`)}"></button>
    <div class="card-body">
      <h3 class="card-name">${esc(name)}</h3>
      ${desc ? `<p class="card-desc">${esc(desc)}</p>` : ""}
      <div class="card-meta"><span class="price">${item.soldOut ? esc(t("sold_out")) : price}</span>${item.portion ? `<span class="portion">${esc(item.portion)}</span>` : ""}</div>
      ${badgesHtml(item.badges)}
    </div>
    <div class="card-media">
      ${item.photo ? photoHtml(item.photo, "") : `<span class="ph ph-empty" aria-hidden="true">${esc(icon ?? "🍩")}</span>`}
      ${item.soldOut || !state.menu!.settings.ordersEnabled ? "" : `<button type="button" class="plus" data-add="${item.id}" aria-label="${esc(`${t("add")}: ${name}`)}">+</button>`}
    </div>
  </article>`;
}

function renderMenu(): void {
  const q = state.query.trim();
  const sections = visibleSections()
    .map((s) => ({ ...s, items: s.items.filter((i) => matches(i, q)) }))
    .filter((s) => s.items.length);

  $("#tabs").innerHTML = q
    ? ""
    : sections.map((s, i) => `<a class="tab" href="#s-${esc(s.id)}" data-tab="${esc(s.id)}" ${i === 0 ? 'aria-current="true"' : ""}>${s.icon ? `<span aria-hidden="true">${esc(s.icon)}</span>` : ""}${esc(pick(s.title))}</a>`).join("");
  $("#tabs").hidden = Boolean(q) || sections.length < 2;

  $("#menu").innerHTML =
    (q ? "" : notices() + repeatCard()) +
    (sections.length
      ? sections
          .map(
            (s: PublicSection) => `<section class="sec" id="s-${esc(s.id)}" aria-labelledby="h-${esc(s.id)}">
              <h2 class="sec-title" id="h-${esc(s.id)}">${esc(pick(s.title))}</h2>
              <div class="cards">${s.items.map((i) => cardHtml(i, s.icon)).join("")}</div>
            </section>`,
          )
          .join("")
      : `<p class="empty">${esc(q ? t("search_empty") : t("loading"))}</p>`);
  scrollSpy();
  renderCartBar();
}

let spy: IntersectionObserver | null = null;
function scrollSpy(): void {
  spy?.disconnect();
  const tabs = $("#tabs");
  const visible = new Map<string, number>();
  spy = new IntersectionObserver(
    (entries) => {
      for (const e of entries) visible.set(e.target.id, e.isIntersecting ? e.intersectionRect.top : Infinity);
      const top = [...visible.entries()].filter(([, v]) => v !== Infinity).sort((a, b) => a[1] - b[1])[0];
      if (!top) return;
      const id = top[0].slice(2);
      tabs.querySelectorAll<HTMLElement>(".tab").forEach((tab) => {
        const on = tab.dataset.tab === id;
        if (on) tab.setAttribute("aria-current", "true");
        else tab.removeAttribute("aria-current");
        if (on) tab.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" });
      });
    },
    { rootMargin: "-120px 0px -55% 0px" },
  );
  document.querySelectorAll(".sec").forEach((s) => spy!.observe(s));
}

function addQuick(id: number): void {
  const item = state.menu!.sections.flatMap((s) => s.items).find((i) => i.id === id);
  if (!item) return;
  if (!quickAdd(item)) return openProduct(item);
  state.cart.add({ productId: id, modifierIds: [], count: 1 });
  bumpCart();
  toast(`${t("added")}: ${pick(item.name)}`);
}

function bindMenu(): void {
  $("#menu").addEventListener("click", (e) => {
    const el = e.target as HTMLElement;
    const add = el.closest<HTMLElement>("[data-add]");
    if (add) return addQuick(Number(add.dataset.add));
    const open = el.closest<HTMLElement>("[data-open]");
    if (open) {
      const item = state.menu!.sections.flatMap((s) => s.items).find((i) => i.id === Number(open.dataset.open));
      if (item && !item.soldOut) openProduct(item);
      return;
    }
    if (el.closest("#repeatLast")) {
      const last = storage.get<LastOrder | null>(LAST_KEY, null);
      last?.lines.forEach((l) => state.cart.add(l));
      bumpCart();
      openCart();
    }
  });
  $("#tabs").addEventListener("click", (e) => {
    const a = (e.target as HTMLElement).closest<HTMLAnchorElement>(".tab");
    if (!a) return;
    e.preventDefault();
    const target = document.getElementById(`s-${a.dataset.tab}`);
    const y = (target?.getBoundingClientRect().top ?? 0) + scrollY - ($("#top").offsetHeight + $("#tabs").offsetHeight) - 8;
    scrollTo({ top: y, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  });
  $("#searchBtn").addEventListener("click", () => {
    $("#searchRow").hidden = false;
    $("#searchInput").focus();
  });
  $("#searchClose").addEventListener("click", () => {
    state.query = "";
    $<HTMLInputElement>("#searchInput").value = "";
    $("#searchRow").hidden = true;
    renderMenu();
  });
  $("#searchInput").addEventListener("input", (e) => {
    state.query = (e.target as HTMLInputElement).value;
    renderMenu();
    scrollTo({ top: 0 });
  });
  $("#langBtn").addEventListener("click", () => {
    const menu = $("#langMenu");
    menu.hidden = !menu.hidden;
    $("#langBtn").setAttribute("aria-expanded", String(!menu.hidden));
  });
  $("#langMenu").innerHTML = LANGS.map((l) => `<button type="button" role="menuitemradio" data-lang="${l}">${LANG_LABEL[l]}</button>`).join("");
  $("#langMenu").addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-lang]");
    if (!b) return;
    setLang(b.dataset.lang as Lang);
    $("#langMenu").hidden = true;
    $("#langBtn").setAttribute("aria-expanded", "false");
    rerender();
  });
  $("#cartbar").addEventListener("click", () => openCart());
  state.cart.onChange(() => renderCartBar());
}

function rerender(): void {
  renderHeader();
  const r = route();
  if (r.kind === "order") void showStatus(r.id);
  else renderMenu();
  $("#cartbar .cartbar-label").textContent = t("cart");
  $("#langMenu").querySelectorAll<HTMLElement>("[data-lang]").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.lang === lang())));
}

async function load(): Promise<void> {
  const r = route();
  state.tableToken = r.kind === "menu" ? r.table : (sessionStorage.getItem("dc-menu-table") ?? undefined);
  if (r.kind === "menu" && r.table) sessionStorage.setItem("dc-menu-table", r.table);
  try {
    state.menu = await api.menu(state.tableToken);
  } catch (err) {
    if (err instanceof ApiFailure && err.code === "bad_table") {
      sessionStorage.removeItem("dc-menu-table");
      state.tableToken = undefined;
      state.menu = await api.menu().catch(() => null);
      if (state.menu) setTimeout(() => toast(t("bad_table")), 400);
    }
    if (!state.menu) {
      $("#menu").innerHTML = `<div class="load-failed"><p>${esc(t("load_failed"))}</p><button type="button" class="btn-ghost" id="reload">${esc(t("retry"))}</button></div>`;
      $("#reload").addEventListener("click", () => location.reload());
      return;
    }
  }
  applyAccent(state.menu.settings.accent);
  document.title = `${state.menu.settings.name} · ${t("menu")}`;
  rerender();
}

window.addEventListener("popstate", () => {
  if (isSheetOpen()) closeSheet();
  document.body.classList.remove("is-status");
  rerender();
});

initLang();
onNavigate(rerender);
bindMenu();
void load();
