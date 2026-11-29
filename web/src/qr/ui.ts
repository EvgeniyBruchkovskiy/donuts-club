import type { Badge, MenuPhoto } from "../../../functions/src/api/contract";
import { esc, money, reducedMotion } from "./format";
import { t, type Key } from "./i18n";
import { state, visibleSections } from "./state";

export function badgesHtml(badges: Badge[]): string {
  if (!badges.length) return "";
  return `<ul class="badges">${badges.map((b) => `<li class="badge badge-${b}">${esc(t(`b_${b}` as Key))}</li>`).join("")}</ul>`;
}

/** Lazy photo over a blurred placeholder that fades out once the image arrives. */
export function photoHtml(photo: MenuPhoto, alt: string, loading: "lazy" | "eager" = "lazy"): string {
  const blur = photo.blur ? ` style="background-image:url('${esc(photo.blur)}')"` : "";
  return `<span class="ph"${blur}><img src="${esc(photo.url)}" alt="${esc(alt)}" loading="${loading}" decoding="async" onload="this.parentElement.classList.add('is-loaded')"></span>`;
}

let toastTimer = 0;
export function toast(text: string): void {
  const el = document.getElementById("toast")!;
  el.textContent = text;
  el.classList.add("is-shown");
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.remove("is-shown"), 2200);
}

/** The floating «Кошик · 3 · 245 ₴» button. */
export function renderCartBar(): void {
  const bar = document.getElementById("cartbar") as HTMLButtonElement;
  const { count, total } = state.cart.totals(visibleSections());
  const shown = count > 0 && !document.body.classList.contains("is-status");
  bar.hidden = !shown;
  if (!shown) return;
  bar.querySelector(".cartbar-count")!.textContent = String(count);
  bar.querySelector(".cartbar-total")!.textContent = money(total);
  bar.setAttribute("aria-label", `${t("cart")}: ${count}, ${money(total)}`);
  requestAnimationFrame(() => bar.classList.add("is-in"));
}

export function bumpCart(): void {
  renderCartBar();
  if (reducedMotion()) return;
  const n = document.querySelector<HTMLElement>("#cartbar .cartbar-count");
  n?.classList.remove("bump");
  void n?.offsetWidth;
  n?.classList.add("bump");
}
