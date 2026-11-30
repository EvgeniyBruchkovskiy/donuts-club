import type { StopListSection } from "./api";

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Folds case and the apostrophes Ukrainian names use in several spellings. */
export const norm = (s: string) => s.toLowerCase().replace(/[ʼ'’`]/g, "").replace(/ё/g, "е").trim();

export interface ViewState {
  sections: StopListSection[];
  query: string;
  onlyOut: boolean;
  busy: Set<number>;
}

export function filtered(st: ViewState): StopListSection[] {
  const q = norm(st.query);
  return st.sections
    .map((s) => ({ ...s, items: s.items.filter((i) => (!st.onlyOut || i.soldOut) && (!q || norm(i.name).includes(q))) }))
    .filter((s) => s.items.length > 0);
}

export const outCount = (st: ViewState) => st.sections.reduce((n, s) => n + s.items.filter((i) => i.soldOut).length, 0);

export function listHtml(st: ViewState): string {
  const secs = filtered(st);
  if (!secs.length) return `<p class="dc-empty">${st.onlyOut ? "Стоп-лист порожній — усе в наявності." : "Нічого не знайдено."}</p>`;
  return secs
    .map(
      (s) => `<section class="dc-sec">
        <h3>${s.icon ? `${esc(s.icon)} ` : ""}${esc(s.title)}</h3>
        <ul>${s.items
          .map(
            (i) => `<li><button type="button" class="dc-row${i.soldOut ? " is-out" : ""}" data-id="${i.id}" aria-pressed="${i.soldOut}" ${st.busy.has(i.id) ? "disabled" : ""}>
              <span class="dc-name">${esc(i.name)}</span>
              <span class="dc-state">${i.soldOut ? "Немає" : "Є"}</span>
              <span class="dc-switch" aria-hidden="true"></span>
            </button></li>`,
          )
          .join("")}</ul>
      </section>`,
    )
    .join("");
}
