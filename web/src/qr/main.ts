import "./qr.css";
import type { PublicItem, PublicSection } from "../../../functions/src/api/contract";
import { openState } from "../../../functions/src/menu/time";
import { api, ApiFailure } from "./api";
import { openCart } from "./checkout";
import { esc, money, reducedMotion, storage } from "./format";
import { dayName, initLang, LANG_LABEL, LANGS, lang, pick, setLang, t, type Lang } from "./i18n";
import { openProduct } from "./product";
import { closeSheet, isSheetOpen } from "./sheet";
import { onNavigate } from "./nav";
import { LAST_KEY, quickAdd, state, visibleSections, type LastOrder } from "./state";
import { activeIndex, centredLeft } from "./spy";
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

const PLUS_SVG = `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>`;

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
      ${item.soldOut || !state.menu!.settings.ordersEnabled ? "" : `<button type="button" class="plus" data-add="${item.id}" aria-label="${esc(`${t("add")}: ${name}`)}">${PLUS_SVG}</button>`}
    </div>
  </article>`;
}

function sectionHtml(s: PublicSection): string {
  const id = esc(s.id);
  return `<section class="sec" id="s-${id}" aria-labelledby="h-${id}">
    <header class="sec-head">
      ${s.icon ? `<span class="sec-icon" aria-hidden="true">${esc(s.icon)}</span>` : ""}
      <h2 class="sec-title" id="h-${id}" tabindex="-1">${esc(pick(s.title))}</h2>
      <span class="sec-count" aria-hidden="true">${s.items.length}</span>
    </header>
    <div class="cards">${s.items.map((i) => cardHtml(i, s.icon)).join("")}</div>
  </section>`;
}

function renderMenu(): void {
  const q = state.query.trim();
  const sections = visibleSections()
    .map((s) => ({ ...s, items: s.items.filter((i) => matches(i, q)) }))
    .filter((s) => s.items.length);

  const bar = $("#tabs");
  bar.innerHTML = q
    ? ""
    : `<div class="tabs-in">${sections.map((s) => `<a class="tab" href="#s-${esc(s.id)}" data-tab="${esc(s.id)}">${s.icon ? `<span class="tab-icon" aria-hidden="true">${esc(s.icon)}</span>` : ""}<span>${esc(pick(s.title))}</span></a>`).join("")}</div>`;
  bar.hidden = Boolean(q) || sections.length < 2;
  activeId = "";

  $("#menu").innerHTML =
    (q ? "" : notices() + repeatCard()) +
    (sections.length ? sections.map(sectionHtml).join("") : `<p class="empty">${esc(q ? t("search_empty") : t("loading"))}</p>`);
  measureStick();
  spyNow(false);
  renderCartBar();
}

/* ---------- tabs and scroll-spy ---------- */

let activeId = "";
/** A tab was tapped and the page is gliding to its section: the spy keeps quiet until it settles. */
let jumping = false;
/** Where the tapped section's glide ends. */
let jumpY = 0;
let settleTimer = 0;
let spyFrame = 0;

/** Height of the sticky header plus the tab bar. */
function stickHeight(): number {
  const tabs = $("#tabs");
  return $("#top").offsetHeight + (tabs.hidden || document.body.classList.contains("is-status") ? 0 : tabs.offsetHeight);
}

function measureStick(): void {
  const root = document.documentElement.style;
  root.setProperty("--head", `${$("#top").offsetHeight}px`);
  root.setProperty("--stick", `${stickHeight()}px`);
}

function setActive(id: string, smooth: boolean): void {
  if (id === activeId) return;
  activeId = id;
  const bar = $("#tabs");
  const row = bar.querySelector<HTMLElement>(".tabs-in");
  let on: HTMLElement | null = null;
  for (const tab of bar.querySelectorAll<HTMLElement>(".tab")) {
    if (tab.dataset.tab === id) {
      tab.setAttribute("aria-current", "location");
      on = tab;
    } else tab.removeAttribute("aria-current");
  }
  // Only the bar scrolls sideways here; scrollIntoView would also cancel the page's own smooth scroll.
  if (on && row) row.scrollTo({ left: centredLeft(on.offsetLeft, on.offsetWidth, row.clientWidth, row.scrollWidth), behavior: smooth && !reducedMotion() ? "smooth" : "auto" });
}

function spyNow(smooth = true): void {
  spyFrame = 0;
  if (jumping || $("#tabs").hidden || document.body.classList.contains("is-status")) return;
  const secs = [...document.querySelectorAll<HTMLElement>("#menu .sec")];
  const root = document.documentElement;
  const i = activeIndex({
    tops: secs.map((s) => s.getBoundingClientRect().top),
    stick: stickHeight(),
    viewport: innerHeight,
    remain: root.scrollHeight - innerHeight - scrollY,
  });
  if (i >= 0) setActive(secs[i].id.slice(2), smooth);
}

function endJump(): void {
  jumping = false;
  clearTimeout(settleTimer);
  // Still where the tap sent us: keep the tapped tab, even if the page bottomed out before its section
  // reached the top. Moved on in the meantime: let the spy catch up.
  if (Math.abs(scrollY - jumpY) > 2) spyNow();
}

function jumpTo(id: string, byKeyboard: boolean): void {
  const target = document.getElementById(`s-${id}`);
  if (!target) return;
  setActive(id, true);
  jumping = true;
  clearTimeout(settleTimer);
  settleTimer = window.setTimeout(endJump, 300);
  const max = document.documentElement.scrollHeight - innerHeight;
  const y = Math.max(0, Math.min(max, target.getBoundingClientRect().top + scrollY - stickHeight() - 12));
  jumpY = y;
  scrollTo({ top: y, behavior: reducedMotion() ? "auto" : "smooth" });
  if (byKeyboard) target.querySelector<HTMLElement>(".sec-title")?.focus({ preventScroll: true });
  target.classList.remove("is-target");
  void target.offsetWidth;
  target.classList.add("is-target");
  window.setTimeout(() => target.classList.remove("is-target"), 1100);
}

function bindSpy(): void {
  addEventListener(
    "scroll",
    () => {
      if (jumping) {
        clearTimeout(settleTimer);
        settleTimer = window.setTimeout(endJump, 140);
      } else if (!spyFrame) spyFrame = requestAnimationFrame(() => spyNow());
    },
    { passive: true },
  );
  // The guest grabbing the page mid-glide takes over from the tap.
  for (const ev of ["wheel", "touchstart", "keydown"]) addEventListener(ev, () => jumping && endJump(), { passive: true });
  addEventListener("resize", () => {
    measureStick();
    spyNow(false);
  });
  const tabs = $("#tabs");
  tabs.addEventListener("click", (e) => {
    const a = (e.target as HTMLElement).closest<HTMLAnchorElement>(".tab");
    if (!a) return;
    e.preventDefault();
    jumpTo(a.dataset.tab!, e.detail === 0);
  });
  // A mouse wheel over the bar scrolls it sideways on desktop.
  tabs.addEventListener(
    "wheel",
    (e) => {
      const row = tabs.querySelector<HTMLElement>(".tabs-in");
      if (!row || Math.abs(e.deltaY) <= Math.abs(e.deltaX) || row.scrollWidth <= row.clientWidth) return;
      e.preventDefault();
      row.scrollLeft += e.deltaY;
    },
    { passive: false },
  );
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
  /**
   * Show or hide the search row. The row pushes the menu down by its height, so what was under the tabs
   * stays under them; browsers with scroll anchoring would otherwise hide it behind the taller header.
   */
  const toggleSearchRow = (open: boolean) => {
    const y = scrollY;
    $("#searchRow").hidden = !open;
    $("#searchBtn").setAttribute("aria-expanded", String(open));
    measureStick();
    if (scrollY !== y) scrollTo({ top: y, behavior: "instant" });
  };
  const closeSearch = () => {
    const had = state.query.trim() !== "";
    state.query = "";
    $<HTMLInputElement>("#searchInput").value = "";
    toggleSearchRow(false);
    if (had) {
      renderMenu();
      scrollTo({ top: 0 });
    }
    $("#searchBtn").focus({ preventScroll: true });
  };
  $("#searchBtn").addEventListener("click", () => {
    if (!$("#searchRow").hidden) return closeSearch();
    toggleSearchRow(true);
    $("#searchInput").focus({ preventScroll: true });
  });
  $("#searchClose").addEventListener("click", closeSearch);
  $("#searchInput").addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeSearch();
    else if (e.key === "Enter") (e.target as HTMLInputElement).blur();
  });
  $("#searchInput").addEventListener("input", (e) => {
    state.query = (e.target as HTMLInputElement).value;
    renderMenu();
    scrollTo({ top: 0 });
  });
  const setLangMenu = (open: boolean) => {
    $("#langMenu").hidden = !open;
    $("#langBtn").setAttribute("aria-expanded", String(open));
  };
  $("#langBtn").addEventListener("click", () => setLangMenu($("#langMenu").hidden === true));
  document.addEventListener("click", (e) => {
    if (!$("#langMenu").hidden && !(e.target as HTMLElement).closest(".lang")) setLangMenu(false);
  });
  $(".lang").addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || $("#langMenu").hidden) return;
    setLangMenu(false);
    $("#langBtn").focus();
  });
  $("#langMenu").innerHTML = LANGS.map((l) => `<button type="button" role="menuitemradio" data-lang="${l}">${LANG_LABEL[l]}</button>`).join("");
  $("#langMenu").addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-lang]");
    if (!b) return;
    setLang(b.dataset.lang as Lang);
    setLangMenu(false);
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
bindSpy();
void load();
