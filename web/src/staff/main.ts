import "../styles/main.css";
import "../styles/account.css";
import "../styles/feedback.css";
import { httpsCallable } from "firebase/functions";
import { errorMessage, serverText } from "../account/errors";
import { prettyPhone, purchaseDate } from "../account/format";
import { functions } from "../lib/firebaseApp";
import { IDLE_PAUSE_MS, idleText, isProjectorView, MODE_LABEL, offlineText, PENDING_POLL_MS, POLL_MS, problemText, PS4_LABEL, pultText, runningSwitch, SLOW_SWITCH_MS, switchState, type Pending, type ProjectorAccess, type ProjectorMode, type ProjectorView } from "./projector";

interface FeedbackView { id: string; createdAt: string; clean: number; staff: number; comment: string; wish?: string; name?: string; phone?: string; hidden?: boolean }
interface FeedbackList { items: FeedbackView[]; stats: { count: number; clean: number | null; staff: number | null } }
type Req =
  | { pin: string; action: "login" | "feedback" | "projector" | "pultReset" }
  | { pin: string; action: "hide"; id: string; hidden: boolean }
  | { pin: string; action: "projectorSet"; mode: ProjectorMode }
  | { pin: string; action: "projectorAccess"; access: ProjectorAccess };
type Tab = "projector" | "reviews";

const call = httpsCallable<Req, { ok: true } | FeedbackList | ProjectorView>(functions, "staffAction");
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const PIN_KEY = "dc-staff-pin";
const TAB_KEY = "dc-staff-tab";

function show(state: "loading" | "pin" | "panel") {
  document.querySelectorAll<HTMLElement>("[data-state]").forEach((el) => (el.hidden = el.dataset.state !== state));
  $("logout").hidden = state !== "panel";
  if (state === "pin") requestAnimationFrame(() => $("pinInput").focus());
  if (state === "panel") openTab(savedTab());
  else stopPolling();
}

/** Our server messages (wrong PIN, lockout) are Ukrainian; pass them through. */
function message(err: unknown): string {
  const e = err as { code?: string; message?: string };
  if (e?.code === "functions/resource-exhausted" && e.message) return serverText(e.message);
  return errorMessage(err);
}

function setError(id: string, err: unknown) {
  const el = $(id);
  el.textContent = err ? (typeof err === "string" ? err : message(err)) : "";
  el.hidden = !err;
}

function busy(btn: HTMLButtonElement, on: boolean) {
  btn.disabled = on;
  btn.classList.toggle("is-busy", on);
}

const saved = (key: string) => ({
  get: () => { try { return localStorage.getItem(key) ?? ""; } catch { return ""; } },
  set: (v: string) => { try { if (v) localStorage.setItem(key, v); else localStorage.removeItem(key); } catch { /* private mode */ } },
});
const store = saved(PIN_KEY);
const tabStore = saved(TAB_KEY);
let pin = "";

function isBadPin(err: unknown) {
  return (err as { code?: string })?.code === "functions/failed-precondition";
}

function logout(reason?: unknown) {
  pin = "";
  reviewsLoaded = false;
  pending = null;
  syncLock();
  store.set("");
  $<HTMLInputElement>("pinInput").value = "";
  setError("pinError", reason ?? null);
  show("pin");
}

/* ---------- PIN ---------- */
const pinBtn = $<HTMLButtonElement>("pinSubmit");
$("pinForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const value = $<HTMLInputElement>("pinInput").value.trim();
  if (!value) return setError("pinError", "Введіть PIN.");
  busy(pinBtn, true);
  setError("pinError", null);
  try {
    await call({ pin: value, action: "login" });
    pin = value;
    store.set(value);
    show("panel");
  } catch (err) {
    setError("pinError", err);
  } finally {
    busy(pinBtn, false);
  }
});
$("logout").addEventListener("click", () => logout());

let tab: Tab = "projector";
let reviewsLoaded = false;

function savedTab(): Tab {
  return tabStore.get() === "reviews" ? "reviews" : "projector";
}

function openTab(next: Tab) {
  tab = next;
  tabStore.set(next);
  document.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((b) => {
    const on = b.dataset.tab === next;
    b.setAttribute("aria-selected", String(on));
    b.tabIndex = on ? 0 : -1;
  });
  document.querySelectorAll<HTMLElement>("[data-panel]").forEach((p) => (p.hidden = p.dataset.panel !== next));
  if (next === "reviews" && !reviewsLoaded) {
    reviewsLoaded = true;
    void loadReviews();
  }
  if (next === "projector") resumePolling();
  else stopPolling();
}

document.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((b) => {
  b.addEventListener("click", () => openTab(b.dataset.tab === "reviews" ? "reviews" : "projector"));
  b.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const other = b.dataset.tab === "reviews" ? "projector" : "reviews";
    openTab(other);
    $(`tab-${other}`).focus();
  });
});

const modeButtons = [...document.querySelectorAll<HTMLButtonElement>("[data-mode]")];
const accessButtons = [...document.querySelectorAll<HTMLButtonElement>("[data-access]")];
const pultReset = $<HTMLButtonElement>("pjPultReset");
let pollTimer: number | undefined;
let polling = false;
let paused = false;
let lastActionAt = Date.now();
let pending: (Pending & { mode: ProjectorMode }) | null = null;
let lastView: ProjectorView | null = null;

const panelOpen = () => !document.querySelector<HTMLElement>('[data-state="panel"]')!.hidden;

function stopPolling() {
  window.clearTimeout(pollTimer);
  pollTimer = undefined;
}

function schedule(ms = POLL_MS) {
  stopPolling();
  pollTimer = window.setTimeout(() => void refreshProjector(), ms);
}

function canPoll() {
  return pin !== "" && tab === "projector" && !paused && document.visibilityState === "visible" && panelOpen();
}

function setPaused(on: boolean) {
  paused = on;
  $("pjPaused").hidden = !on;
  if (on) stopPolling();
}

function noteActivity() {
  lastActionAt = Date.now();
}

function resumePolling() {
  noteActivity();
  setPaused(false);
  if (canPoll()) void refreshProjector();
}

async function refreshProjector() {
  if (!canPoll()) return stopPolling();
  if (Date.now() - lastActionAt >= IDLE_PAUSE_MS) return setPaused(true);
  if (polling) return schedule();
  polling = true;
  try {
    const { data } = await call({ pin, action: "projector" });
    if (isProjectorView(data)) {
      setError("pjError", null);
      renderProjector(data);
    }
  } catch (err) {
    if (isBadPin(err)) return logout("PIN змінився. Увійдіть знову.");
    setError("pjError", err);
  } finally {
    polling = false;
    if (canPoll()) schedule(pending ? PENDING_POLL_MS : POLL_MS);
  }
}

function renderProjector(view: ProjectorView) {
  lastView = view;
  const { status } = view;
  const row = $("pjOnlineRow");
  row.dataset.online = view.online ? "yes" : "no";
  $("pjOnline").textContent = view.online ? "Проектор на зв’язку" : "Проектор офлайн";
  $("pjLabel").textContent = view.online ? "Зараз на проекторі" : "Останній відомий режим";
  $("pjMode").textContent = status ? MODE_LABEL[status.mode] : "—";
  $("pjPs4").textContent = status ? `PlayStation 4: ${PS4_LABEL[status.ps4]}` : "";
  const idle = status && view.online ? idleText(status.idleIn) : "";
  $("pjIdle").textContent = idle;
  $("pjIdle").hidden = !idle;
  const offline = offlineText(view);
  $("pjOffline").textContent = offline;
  $("pjOffline").hidden = !offline;
  const problem = problemText(view);
  $("pjProblem").textContent = problem;
  $("pjProblem").hidden = !problem;
  renderAccess(view.access ?? "all");
  $("pjPult").textContent = pultText(view.pult ?? 0);
  for (const b of modeButtons) b.classList.toggle("is-current", Boolean(status && view.online && b.dataset.mode === status.mode));
  renderPending();
}

let sending: HTMLButtonElement | null = null;
let unlockTimer: number | undefined;

function syncLock() {
  const switching = pending && lastView && switchState(lastView, pending, Date.now()) === "waiting" ? pending.mode : null;
  const target = sending ?? modeButtons.find((b) => b.dataset.mode === switching) ?? null;
  for (const b of [...modeButtons, ...accessButtons, pultReset]) {
    b.disabled = target !== null;
    b.classList.toggle("is-busy", b === target);
  }
}

function renderPending() {
  if (!pending && lastView) pending = runningSwitch(lastView, Date.now());
  const note = $("pjNote");
  const state = pending && lastView ? switchState(lastView, pending, Date.now()) : "done";
  if (state === "done") pending = null;
  note.hidden = state === "done";
  note.classList.toggle("is-slow", state === "slow");
  window.clearTimeout(unlockTimer);
  if (state === "waiting" && pending) {
    note.textContent = `Перемикаю на «${MODE_LABEL[pending.mode]}»… Зачекайте, ще раз натискати не треба.`;
    unlockTimer = window.setTimeout(renderPending, Math.max(0, pending.sentAt + SLOW_SWITCH_MS - Date.now()) + 50);
  }
  if (state === "slow" && pending) {
    note.textContent = lastView?.online
      ? `Проектор ще не перемкнувся на «${MODE_LABEL[pending.mode]}». Зачекайте трохи або натисніть ще раз.`
      : `Проектор офлайн. Він перемкнеться на «${MODE_LABEL[pending.mode]}», якщо з’явиться на зв’язку протягом 10 хвилин. Перевірте, чи він увімкнений і підключений до Wi-Fi.`;
  }
  syncLock();
}

async function sendLocked(btn: HTMLButtonElement, action: () => Promise<void>) {
  if (sending || btn.disabled) return;
  noteActivity();
  sending = btn;
  syncLock();
  setError("pjError", null);
  try {
    await action();
  } catch (err) {
    if (isBadPin(err)) return logout("PIN змінився. Увійдіть знову.");
    setError("pjError", err);
  } finally {
    sending = null;
    syncLock();
  }
}

function sendMode(mode: ProjectorMode, btn: HTMLButtonElement) {
  setPaused(false);
  return sendLocked(btn, async () => {
    try {
      const { data } = await call({ pin, action: "projectorSet", mode });
      if (isProjectorView(data) && data.command) {
        pending = { mode, seq: data.command.seq, sentAt: Date.now() };
        renderProjector(data);
      }
    } finally {
      if (canPoll()) schedule(PENDING_POLL_MS);
    }
  });
}

const ACCESS_HINT: Record<ProjectorAccess, string> = {
  all: "Гості бачать усе MEGOGO: фільми, серіали, телеканали. Покупки, вхід і зміна профілю заблоковані.",
  tvall: "Усі телеканали MEGOGO, разом із записами передач. Фільми, серіали й пошук закриті.",
  tv: "Лише 124 канали «Бізнес ТБ» з передплати MEGOGO для кафе (з позначкою «Бізнес»), разом із записами їхніх передач. Інші канали, фільми, серіали й пошук закриті.",
};

function renderAccess(access: ProjectorAccess) {
  for (const b of accessButtons) b.setAttribute("aria-checked", String(b.dataset.access === access));
  $("pjAccessHint").textContent = ACCESS_HINT[access];
}

function sendAccess(access: ProjectorAccess, btn: HTMLButtonElement) {
  return sendLocked(btn, async () => {
    const { data } = await call({ pin, action: "projectorAccess", access });
    if (isProjectorView(data)) renderProjector(data);
  });
}

for (const b of accessButtons) {
  b.addEventListener("click", () => {
    const access = b.dataset.access;
    if (access === "all" || access === "tvall" || access === "tv") void sendAccess(access, b);
  });
}

for (const b of modeButtons) {
  b.addEventListener("click", () => {
    const mode = b.dataset.mode;
    if (mode === "idle" || mode === "ps" || mode === "kino") void sendMode(mode, b);
  });
}
pultReset.addEventListener("click", () => void sendLocked(pultReset, async () => {
  const { data } = await call({ pin, action: "pultReset" });
  if (isProjectorView(data)) renderProjector(data);
}));
$("pjResume").addEventListener("click", () => resumePolling());
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && tab === "projector" && pin) resumePolling();
  else stopPolling();
});
for (const ev of ["pointerdown", "keydown"] as const) document.addEventListener(ev, () => { if (!paused) noteActivity(); }, { passive: true });

/* ---------- reviews ---------- */
const stars = (n: number) => "★".repeat(n) + "☆".repeat(5 - n);

function renderReviews({ items, stats }: FeedbackList) {
  $("statCount").textContent = String(stats.count);
  $("statClean").textContent = stats.clean === null ? "—" : `${stats.clean}★`;
  $("statStaff").textContent = stats.staff === null ? "—" : `${stats.staff}★`;
  const list = $("reviewsList");
  list.innerHTML = "";
  for (const f of items) {
    const li = document.createElement("li");
    li.className = "st-item" + (Math.min(f.clean, f.staff) <= 3 ? " is-low" : "");
    const head = document.createElement("div");
    head.className = "st-item-head";
    const when = document.createElement("span");
    when.textContent = purchaseDate(f.createdAt);
    head.append(when);
    const scores = document.createElement("div");
    scores.className = "st-scores";
    const s1 = document.createElement("span");
    s1.textContent = `Чистота ${stars(f.clean)}`;
    const s2 = document.createElement("span");
    s2.textContent = `Бариста ${stars(f.staff)}`;
    scores.append(s1, s2);
    li.append(head, scores);
    if (f.comment) {
      const c = document.createElement("p");
      c.className = "st-comment";
      c.textContent = f.comment;
      li.append(c);
    }
    if (f.wish) {
      const w = document.createElement("p");
      w.className = "st-wish";
      const k = document.createElement("b");
      k.textContent = "Побажання до меню: ";
      w.append(k, f.wish);
      li.append(w);
    }
    if (f.name || f.phone) {
      const c = document.createElement("p");
      c.className = "st-contact";
      c.append(f.name ?? "");
      if (f.phone) {
        const a = document.createElement("a");
        a.href = `tel:+${f.phone}`;
        a.textContent = prettyPhone(`+${f.phone}`);
        c.append(f.name ? " · " : "", a);
      }
      li.append(c);
    }
    if (f.comment) li.append(siteSwitch(f));
    list.append(li);
  }
  $("reviewsEmpty").hidden = items.length > 0;
}

/** Reviews with text show on the site (name, no phone) until a barista hides them here. */
function siteSwitch(f: FeedbackView): HTMLElement {
  const row = document.createElement("div");
  row.className = "st-site" + (f.hidden ? " is-hidden" : "");
  const label = document.createElement("span");
  label.textContent = f.hidden ? "Приховано з сайту" : "Показується на сайті";
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "st-site-btn";
  btn.textContent = f.hidden ? "Показати на сайті" : "Сховати з сайту";
  btn.addEventListener("click", async () => {
    busy(btn, true);
    setError("reviewsError", null);
    try {
      await call({ pin, action: "hide", id: f.id, hidden: !f.hidden });
      await loadReviews();
    } catch (err) {
      if (isBadPin(err)) return logout("PIN змінився. Увійдіть знову.");
      setError("reviewsError", err);
      busy(btn, false);
    }
  });
  row.append(label, btn);
  return row;
}

const reloadBtn = $<HTMLButtonElement>("reviewsReload");
async function loadReviews() {
  busy(reloadBtn, true);
  setError("reviewsError", null);
  try {
    const { data } = await call({ pin, action: "feedback" });
    if ("items" in data) renderReviews(data);
  } catch (err) {
    if (isBadPin(err)) return logout("PIN змінився. Увійдіть знову.");
    setError("reviewsError", err);
  } finally {
    busy(reloadBtn, false);
  }
}
reloadBtn.addEventListener("click", () => void loadReviews());

/* ---------- start: a saved PIN skips the login screen ---------- */
pin = store.get();
if (pin) {
  call({ pin, action: "login" })
    .then(() => show("panel"))
    .catch((err) => (isBadPin(err) ? logout() : logout(err)));
} else {
  show("pin");
}

// Dev-only hook for visual checks (stripped from production builds).
if (import.meta.env.DEV) {
  Object.assign(window, { __staff: { show, renderReviews, renderProjector, setError } });
}
