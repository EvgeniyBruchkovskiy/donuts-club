import { AdminFailure } from "./api";
import { at, type AKey } from "./i18n";

export { esc, money } from "../qr/format";

export const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel)!;
export const $$ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => [...root.querySelectorAll<T>(sel)];

let timer = 0;
export function toast(text: string, kind: "ok" | "err" = "ok"): void {
  const el = $("#toast");
  el.textContent = text;
  el.dataset.kind = kind;
  el.classList.add("is-shown");
  clearTimeout(timer);
  timer = window.setTimeout(() => el.classList.remove("is-shown"), kind === "err" ? 4500 : 2200);
}

const KNOWN: Partial<Record<string, AKey>> = {
  network: "network",
  owner_only: "owner_only",
  bad_password: "bad_password",
  password_short: "password_short",
  too_many: "too_many",
  bad_login: "bad_login",
};

export function failText(err: unknown): string {
  const code = err instanceof AdminFailure ? err.code : "unknown";
  const k = KNOWN[code];
  if (k) return at(k);
  if (/^bad_/.test(code)) return at("bad_form");
  return at("err", { e: code });
}

export function fail(err: unknown): void {
  toast(failText(err), "err");
}

/** A destructive button asks once more inline instead of a blocking confirm(). */
export function twoStep(btn: HTMLButtonElement, action: () => void): void {
  btn.addEventListener("click", () => {
    if (btn.dataset.armed) {
      delete btn.dataset.armed;
      action();
      return;
    }
    const label = btn.textContent;
    btn.dataset.armed = "1";
    btn.textContent = at("sure");
    setTimeout(() => {
      if (btn.dataset.armed) {
        delete btn.dataset.armed;
        btn.textContent = label;
      }
    }, 3000);
  });
}

export function switchHtml(name: string, checked: boolean, label: string, extra = ""): string {
  return `<label class="sw" ${extra}><input type="checkbox" role="switch" name="${name}" ${checked ? "checked" : ""}><span class="sw-track" aria-hidden="true"></span><span class="sw-label">${label}</span></label>`;
}

export function kyivToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Kyiv", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

export function timeShort(iso: string): string {
  return new Intl.DateTimeFormat("uk-UA", { timeZone: "Europe/Kyiv", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
}

export function whenShort(iso: string): string {
  return new Intl.DateTimeFormat("uk-UA", { timeZone: "Europe/Kyiv", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
}
