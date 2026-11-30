import { loadStopList, RequestError, setSoldOut, type StopListSection } from "./api";
import { CSS } from "./styles";
import { listHtml, outCount, type ViewState } from "./view";

/**
 * «Стоп-лист QR-меню» on the Poster terminal: the barista marks menu items as sold out.
 * Only our QR menu changes (guests see «Немає в наявності» and can't order); Poster keeps selling.
 */
const CACHE = "dc-stoplist";
const st: ViewState = { sections: [], query: "", onlyOut: false, busy: new Set() };
let root: HTMLElement | null = null;
let toastTimer = 0;

function container(): HTMLElement {
  if (root) return root;
  const host = document.getElementById("app-container") ?? document.body;
  const style = document.createElement("style");
  style.textContent = CSS;
  document.head.appendChild(style);
  root = document.createElement("div");
  root.id = "dc-stop";
  root.innerHTML = `
    <div class="dc-bar">
      <input class="dc-search" type="search" placeholder="Пошук товару" aria-label="Пошук товару" autocomplete="off">
      <button type="button" class="dc-chip" aria-pressed="false">Стоп-лист</button>
      <button type="button" class="dc-btn" data-reload aria-label="Оновити">↻</button>
    </div>
    <div class="dc-list" aria-live="polite"></div>
    <div class="dc-note">Позначки діють лише в QR-меню для гостей. На касі товар продається як завжди.</div>`;
  host.appendChild(root);
  const search = root.querySelector<HTMLInputElement>(".dc-search")!;
  search.addEventListener("input", () => {
    st.query = search.value;
    render();
  });
  root.querySelector(".dc-chip")!.addEventListener("click", () => {
    st.onlyOut = !st.onlyOut;
    render();
  });
  root.querySelector("[data-reload]")!.addEventListener("click", () => void refresh());
  root.querySelector(".dc-list")!.addEventListener("click", (e) => {
    const row = (e.target as HTMLElement).closest<HTMLButtonElement>(".dc-row");
    if (row && !row.disabled) void toggle(Number(row.dataset.id));
  });
  return root;
}

function render(): void {
  const el = container();
  const chip = el.querySelector<HTMLButtonElement>(".dc-chip")!;
  const n = outCount(st);
  chip.setAttribute("aria-pressed", String(st.onlyOut));
  chip.innerHTML = `Стоп-лист${n ? `<b>${n}</b>` : ""}`;
  el.querySelector(".dc-list")!.innerHTML = listHtml(st);
}

function message(title: string, text: string): void {
  container().querySelector(".dc-list")!.innerHTML = `<p class="dc-msg"><b>${title}</b>${text}</p>`;
}

function toast(text: string): void {
  const el = container();
  el.querySelector(".dc-toast")?.remove();
  const t = document.createElement("div");
  t.className = "dc-toast";
  t.setAttribute("role", "status");
  t.textContent = text;
  el.appendChild(t);
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => t.remove(), 3000);
}

const why = (err: unknown) =>
  err instanceof RequestError && err.code === 0 ? "Немає зв'язку з інтернетом." : err instanceof RequestError && err.code === 403 ? "Сервер не прийняв підпис застосунку." : "Сервер не відповів.";

async function refresh(): Promise<void> {
  if (!st.sections.length) message("Завантаження…", "");
  try {
    st.sections = (await loadStopList()).sections;
    try {
      localStorage.setItem(CACHE, JSON.stringify(st.sections));
    } catch {
      /* storage full or off */
    }
    render();
  } catch (err) {
    if (st.sections.length) toast(`Не вдалося оновити. ${why(err)}`);
    else message("Не вдалося завантажити меню", why(err));
  }
}

function find(id: number) {
  for (const s of st.sections) for (const i of s.items) if (i.id === id) return i;
  return null;
}

async function toggle(id: number): Promise<void> {
  const item = find(id);
  if (!item) return;
  const next = !item.soldOut;
  st.busy.add(id);
  item.soldOut = next;
  render();
  try {
    item.soldOut = (await setSoldOut(id, next)).soldOut;
    toast(next ? `«${item.name}» — немає в наявності` : `«${item.name}» знову в меню`);
  } catch (err) {
    item.soldOut = !next;
    toast(`Не збережено. ${why(err)}`);
  } finally {
    st.busy.delete(id);
    render();
  }
}

function open(): void {
  try {
    const cached = JSON.parse(localStorage.getItem(CACHE) ?? "null") as StopListSection[] | null;
    if (cached && !st.sections.length) st.sections = cached;
  } catch {
    /* ignore a broken cache */
  }
  container();
  if (st.sections.length) render();
  Poster.interface.popup({ width: 760, height: 620, title: "Стоп-лист QR-меню" });
  void refresh();
}

Poster.interface.showApplicationIconAt({ functions: "Стоп-лист QR-меню", order: "Стоп-лист QR-меню" });
Poster.on("applicationIconClicked", () => open());
