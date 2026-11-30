import type { PublicItem } from "../../../functions/src/api/contract";
import { formatNational, isComplete, nationalDigits, PLACEHOLDER } from "../account/phoneMask";
import { api, ApiFailure } from "./api";
import { esc, money, randomKey, storage } from "./format";
import { pick, t, type Key } from "./i18n";
import { goOrder } from "./nav";
import { openProduct } from "./product";
import { closeSheet, openSheet } from "./sheet";
import { GUEST_KEY, itemById, LAST_KEY, PENDING_KEY, quickAdd, state, visibleSections, type Guest, type LastOrder } from "./state";
import { bumpCart, renderCartBar } from "./ui";

function upsellItems(): PublicItem[] {
  const inCart = new Set(state.cart.lines.map((l) => l.productId));
  const ids = [...new Set(state.cart.lines.flatMap((l) => itemById(l.productId)?.upsell ?? []))].filter((id) => !inCart.has(id));
  return ids
    .map(itemById)
    .filter((i): i is PublicItem => Boolean(i && !i.soldOut))
    .slice(0, 3);
}

function cartView(body: HTMLElement): void {
  const lines = state.cart.priced(visibleSections());
  const total = lines.reduce((s, l) => s + l.unitPrice * l.count, 0);
  const ups = state.menu!.settings.ordersEnabled ? upsellItems() : [];
  body.innerHTML = `
    <header class="sh-head"><h2 class="sh-title">${esc(t("cart_title"))}</h2></header>
    ${
      lines.length
        ? `<ul class="lines">${lines
            .map(
              (l) => `<li class="line" data-key="${esc(l.key)}">
            <div class="line-main"><span class="line-name">${esc(pick(l.item.name))}</span>
              ${l.variantName || l.modifierNames.length ? `<span class="line-sub">${esc([l.variantName, ...l.modifierNames].filter(Boolean).join(" · "))}</span>` : ""}
              <span class="line-price">${money(l.unitPrice * l.count)}</span></div>
            <div class="stepper stepper-sm" role="group" aria-label="${esc(`${t("qty")}: ${pick(l.item.name)}`)}">
              <button type="button" class="step" data-dec="${esc(l.key)}" aria-label="${esc(l.count === 1 ? t("remove") : t("less"))}">${l.count === 1 ? "×" : "−"}</button>
              <output class="step-n">${l.count}</output>
              <button type="button" class="step" data-inc="${esc(l.key)}" aria-label="${t("more")}">+</button>
            </div>
          </li>`,
            )
            .join("")}</ul>`
        : `<p class="empty">${esc(t("cart_empty"))}</p>`
    }
    ${
      ups.length
        ? `<section class="upsell" aria-label="${esc(t("upsell"))}"><h3 class="upsell-title">${esc(t("upsell"))}</h3><div class="upsell-row">${ups
            .map(
              (i) => `<button type="button" class="up" data-up="${i.id}">
              ${i.photo ? `<span class="ph is-loaded"><img src="${esc(i.photo.thumb ?? i.photo.url)}" alt="" loading="lazy"></span>` : `<span class="ph ph-empty" aria-hidden="true">🍩</span>`}
              <span class="up-name">${esc(pick(i.name))}</span><span class="up-price">+ ${money(i.price)}</span></button>`,
            )
            .join("")}</div></section>`
        : ""
    }
    ${lines.length ? `<label class="field"><span class="field-label">${esc(t("comment"))}</span><textarea id="cartComment" rows="2" maxlength="300" placeholder="${esc(t("comment_ph"))}">${esc(state.cart.comment)}</textarea></label>` : ""}
    ${lines.length && state.menu!.settings.ordersEnabled ? `<div class="sh-foot"><button type="button" class="btn-primary btn-wide" id="toCheckout">${esc(t("checkout", { p: money(total) }))}</button></div>` : ""}`;

  body.querySelector("#cartComment")?.addEventListener("input", (e) => state.cart.setComment((e.target as HTMLTextAreaElement).value.slice(0, 300)));
  body.onclick = (e) => {
    const el = e.target as HTMLElement;
    const dec = el.closest<HTMLElement>("[data-dec]");
    const inc = el.closest<HTMLElement>("[data-inc]");
    const up = el.closest<HTMLElement>("[data-up]");
    if (dec || inc) {
      const key = (dec ?? inc)!.dataset.dec ?? (dec ?? inc)!.dataset.inc!;
      const line = state.cart.lines.find((l) => l.key === key);
      if (line) state.cart.setCount(key, line.count + (inc ? 1 : -1));
      bumpCart();
      return cartView(body);
    }
    if (up) {
      const item = itemById(Number(up.dataset.up));
      if (!item) return;
      if (!quickAdd(item)) return openProduct(item);
      state.cart.add({ productId: item.id, modifierIds: [], count: 1 });
      bumpCart();
      return cartView(body);
    }
    if (el.closest("#toCheckout")) checkoutView(body);
  };
}

function checkoutView(body: HTMLElement): void {
  const m = state.menu!;
  const guest = storage.get<Guest>(GUEST_KEY, { phone: "", name: "", type: "here" });
  let national = nationalDigits(guest.phone);
  let type: Guest["type"] = m.table ? "here" : guest.type;
  const total = state.cart.totals(visibleSections()).total;
  const hint = pick(m.settings.texts.checkoutHint) || t("phone_hint");

  body.innerHTML = `
    <header class="sh-head"><button type="button" class="back" id="backToCart" aria-label="${esc(t("cart_title"))}">←</button><h2 class="sh-title">${esc(t("checkout_title"))}</h2></header>
    <form class="checkout" novalidate>
      ${
        m.table
          ? `<p class="chip-table">🪑 ${esc(t("at_table", { table: m.table.name }))}</p>`
          : `<fieldset class="seg"><legend class="field-label">${esc(t("where"))}</legend>
            <label><input type="radio" name="type" value="here" ${type === "here" ? "checked" : ""}><span>${esc(t("here"))}</span></label>
            <label><input type="radio" name="type" value="takeaway" ${type === "takeaway" ? "checked" : ""}><span>${esc(t("takeaway"))}</span></label></fieldset>`
      }
      <label class="field"><span class="field-label">${esc(t("phone"))}</span>
        <span class="phone"><span class="phone-cc">+380</span><input id="phone" type="tel" inputmode="tel" autocomplete="tel-national" placeholder="${PLACEHOLDER}" value="${esc(formatNational(national))}" aria-describedby="phoneHint" required></span>
        <small class="field-hint" id="phoneHint">${esc(hint)}</small></label>
      <label class="field"><span class="field-label">${esc(t("name"))} <small>· ${esc(t("optional"))}</small></span>
        <input id="gname" type="text" autocomplete="given-name" maxlength="40" value="${esc(guest.name)}"></label>
      ${
        m.payOnline
          ? `<fieldset class="seg seg-pay"><label><input type="radio" name="pay" value="till" checked><span>${esc(t("pay_till"))}</span></label>
             <label><input type="radio" name="pay" value="online"><span>${esc(t("pay_online"))}</span></label></fieldset>`
          : `<p class="pay-note">${esc(t("pay_till"))}</p>`
      }
      <p class="total-row"><span>${esc(t("total"))}</span><b>${money(total)}</b></p>
      <p class="form-error" id="orderError" role="alert" hidden></p>
      <div class="sh-foot"><button type="submit" class="btn-primary btn-wide" id="sendOrder">${esc(t("send"))}</button></div>
    </form>`;

  const phone = body.querySelector<HTMLInputElement>("#phone")!;
  const err = body.querySelector<HTMLElement>("#orderError")!;
  const send = body.querySelector<HTMLButtonElement>("#sendOrder")!;
  const showErr = (msg: string | null) => {
    err.textContent = msg ?? "";
    err.hidden = !msg;
  };
  if (!national) requestAnimationFrame(() => phone.focus());

  phone.addEventListener("input", () => {
    national = nationalDigits(phone.value);
    phone.value = formatNational(national);
    phone.setAttribute("aria-invalid", "false");
    showErr(null);
  });
  body.querySelectorAll<HTMLInputElement>('input[name="type"]').forEach((r) => r.addEventListener("change", () => (type = r.value as Guest["type"])));
  body.querySelector("#backToCart")!.addEventListener("click", () => cartView(body));

  body.querySelector("form")!.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (send.disabled) return;
    if (!isComplete(national)) {
      phone.setAttribute("aria-invalid", "true");
      phone.focus();
      return showErr(t("err_bad_phone"));
    }
    const name = body.querySelector<HTMLInputElement>("#gname")!.value.trim();
    const payOnline = body.querySelector<HTMLInputElement>('input[name="pay"][value="online"]')?.checked ?? false;
    storage.set(GUEST_KEY, { phone: national, name, type });
    const key = sessionStorage.getItem(PENDING_KEY) ?? randomKey();
    sessionStorage.setItem(PENDING_KEY, key);
    const lines = state.cart.priced(visibleSections()).map(({ productId, variantId, modifierIds, count }) => ({ productId, ...(variantId !== undefined ? { variantId } : {}), modifierIds, count }));

    send.disabled = true;
    send.textContent = t("sending");
    showErr(null);
    try {
      const appCheckToken = import.meta.env.DEV ? undefined : await (await import("./appCheck")).appCheckToken().catch(() => undefined);
      const res = await api.createOrder({
        idempotencyKey: key,
        ...(state.tableToken ? { tableToken: state.tableToken } : {}),
        type,
        phone: `+380${national}`,
        ...(name ? { name } : {}),
        ...(state.cart.comment.trim() ? { comment: state.cart.comment.trim() } : {}),
        lines,
        ...(payOnline ? { payOnline: true } : {}),
        ...(appCheckToken ? { appCheckToken } : {}),
      });
      sessionStorage.removeItem(PENDING_KEY);
      storage.set(LAST_KEY, { id: res.order.id, at: Date.now(), lines } satisfies LastOrder);
      state.cart.clear();
      closeSheet();
      renderCartBar();
      if (res.payUrl) location.href = res.payUrl;
      else goOrder(res.order.id);
    } catch (err) {
      send.disabled = false;
      send.textContent = t("send");
      const f = err instanceof ApiFailure ? err : new ApiFailure(0, "generic");
      if (f.code === "sold_out" || f.code === "unavailable") {
        const item = itemById(Number(f.data.productId));
        state.cart.remove(Number(f.data.productId));
        sessionStorage.removeItem(PENDING_KEY);
        return showErr(t(`err_${f.code}`, { name: item ? pick(item.name) : "" }));
      }
      const known = ["bad_phone", "closed", "orders_off", "too_many", "bad_table", "app_check", "network"];
      showErr(t((known.includes(f.code) ? `err_${f.code}` : "err_generic") as Key));
    }
  });
}

export function openCart(): void {
  openSheet({ label: t("cart_title"), className: "sheet-cart", render: cartView, onClose: () => renderCartBar() });
}

