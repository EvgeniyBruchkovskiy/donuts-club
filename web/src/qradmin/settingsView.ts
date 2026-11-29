import type { MenuSettings } from "../../../functions/src/api/contract";
import { adminApi } from "./api";
import { cropPhoto } from "./crop";
import { at } from "./i18n";
import { menuState } from "./menuView";
import { $, esc, fail, failText, switchHtml, toast } from "./ui";

const f = (label: string, input: string, hint = "") => `<label class="f"><span>${esc(label)}</span>${input}${hint ? `<small>${esc(hint)}</small>` : ""}</label>`;

export async function showSettings(root: HTMLElement): Promise<void> {
  try {
    menuState.data = await adminApi.menu();
  } catch (e) {
    return fail(e);
  }
  const s = menuState.data.settings;
  const spots = menuState.data.spots;
  const days = at("days").split(",");
  let logoUrl = s.logoUrl ?? "";

  root.innerHTML = `
    <form class="settings" id="sForm" novalidate>
      <section class="card">
        ${f(at("s_name"), `<input class="input" name="name" maxlength="60" required value="${esc(s.name)}">`)}
        <div class="f"><span>${esc(at("s_logo"))}</span><div class="logo-row"><span class="logo-prev">${logoUrl ? `<img src="${esc(logoUrl)}" alt="">` : ""}</span><label class="btn btn-sm">${esc(at("upload_photo"))}<input type="file" accept="image/*" hidden id="logoFile"></label></div></div>
        ${f(at("s_accent"), `<span class="color-row"><input type="color" name="accentPick" value="${esc(s.accent)}"><input class="input" name="accent" value="${esc(s.accent)}" pattern="#[0-9a-fA-F]{6}" maxlength="7"></span>`)}
        ${f(at("s_spot"), `<select class="input" name="spotId"><option value="">—</option>${spots.map((p) => `<option value="${p.id}" ${p.id === s.spotId || (!s.spotId && spots.length === 1) ? "selected" : ""}>${esc(p.name)} (#${p.id})</option>`).join("")}</select>`)}
        ${switchHtml("ordersEnabled", s.ordersEnabled, `${esc(at("s_orders"))}<small>${esc(at("s_orders_hint"))}</small>`)}
      </section>
      <section class="card">
        <h3>${esc(at("s_hours"))}</h3>
        <div class="hours">${[1, 2, 3, 4, 5, 6, 7]
          .map((d) => {
            const h = s.hours[String(d)];
            return `<div class="hours-row" data-day="${d}"><b>${esc(days[d - 1])}</b>
              <input class="input" type="time" name="open${d}" value="${esc(h?.open ?? "09:00")}" ${h ? "" : "disabled"} aria-label="${esc(days[d - 1])} ${esc(at("from"))}">
              <span>–</span>
              <input class="input" type="time" name="close${d}" value="${esc(h?.close === "24:00" ? "00:00" : (h?.close ?? "21:00"))}" ${h ? "" : "disabled"} aria-label="${esc(days[d - 1])} ${esc(at("to"))}">
              <label class="chip"><input type="checkbox" name="off${d}" ${h ? "" : "checked"}><span>${esc(at("s_closed"))}</span></label></div>`;
          })
          .join("")}</div>
      </section>
      <section class="card">
        ${(["uk", "en", "ru"] as const).map((l) => f(`${at("s_greeting")} (${l.toUpperCase()})`, `<input class="input" name="greeting_${l}" maxlength="160" value="${esc(s.texts.greeting?.[l] ?? "")}">`)).join("")}
        ${(["uk", "en", "ru"] as const).map((l) => f(`${at("s_hint")} (${l.toUpperCase()})`, `<input class="input" name="hint_${l}" maxlength="200" value="${esc(s.texts.checkoutHint?.[l] ?? "")}">`)).join("")}
      </section>
      <div class="panel-foot sticky-foot"><button class="btn btn-primary">${esc(at("save"))}</button></div>
    </form>
    <form class="settings card" id="pwForm" autocomplete="on">
      <h3>${esc(at("s_password"))}</h3>
      <input type="text" name="username" autocomplete="username" value="${esc(document.body.dataset.login ?? "")}" hidden>
      ${f(at("s_current"), `<input class="input" type="password" name="current" autocomplete="current-password" required>`)}
      ${f(at("s_new"), `<input class="input" type="password" name="next" autocomplete="new-password" minlength="10" required>`)}
      <button class="btn">${esc(at("save"))}</button>
    </form>`;

  const form = $<HTMLFormElement>("#sForm", root);
  const pick = form.querySelector<HTMLInputElement>('input[name="accentPick"]')!;
  const hex = form.querySelector<HTMLInputElement>('input[name="accent"]')!;
  pick.addEventListener("input", () => (hex.value = pick.value));
  hex.addEventListener("input", () => /^#[0-9a-f]{6}$/i.test(hex.value) && (pick.value = hex.value));
  form.querySelectorAll<HTMLInputElement>('input[name^="off"]').forEach((cb) =>
    cb.addEventListener("change", () => {
      const row = cb.closest<HTMLElement>(".hours-row")!;
      row.querySelectorAll<HTMLInputElement>('input[type="time"]').forEach((i) => (i.disabled = cb.checked));
    }),
  );
  $("#logoFile", root).addEventListener("change", async (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    const c = await cropPhoto(file, 1, 512).catch(() => null);
    if (!c) return;
    try {
      logoUrl = (await adminApi.uploadPhoto(c.data)).url;
      $(".logo-prev", root).innerHTML = `<img src="${esc(logoUrl)}" alt="">`;
    } catch (err) {
      fail(err);
    }
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const v = (k: string) => String(fd.get(k) ?? "").trim();
    const text = (prefix: string) => Object.fromEntries((["uk", "en", "ru"] as const).map((l) => [l, v(`${prefix}_${l}`)]).filter(([, x]) => x));
    const hours: MenuSettings["hours"] = {};
    // A time input can't say 24:00: closing at 00:00 means midnight.
    for (let d = 1; d <= 7; d++) if (!fd.get(`off${d}`)) hours[String(d)] = { open: v(`open${d}`), close: v(`close${d}`) === "00:00" ? "24:00" : v(`close${d}`) };
    const next: MenuSettings = {
      name: v("name"),
      ...(logoUrl ? { logoUrl } : {}),
      accent: v("accent"),
      hours,
      ordersEnabled: form.querySelector<HTMLInputElement>('input[name="ordersEnabled"]')!.checked,
      spotId: v("spotId") ? Number(v("spotId")) : null,
      texts: { greeting: text("greeting") as MenuSettings["texts"]["greeting"], checkoutHint: text("hint") as MenuSettings["texts"]["checkoutHint"] },
    };
    try {
      menuState.data!.settings = await adminApi.saveSettings(next);
      toast(at("saved"));
    } catch (err) {
      fail(err);
    }
  });

  $<HTMLFormElement>("#pwForm", root).addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target as HTMLFormElement);
    try {
      await adminApi.password(String(fd.get("current")), String(fd.get("next")));
      (e.target as HTMLFormElement).reset();
      toast(at("password_changed"));
    } catch (err) {
      toast(failText(err), "err");
    }
  });
}
