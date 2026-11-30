import type { Badge, MenuSection } from "../../../functions/src/api/contract";
import { adminApi } from "./api";
import { cropPhoto } from "./crop";
import { at, type AKey } from "./i18n";
import { itemName, menuState, product, sectionTitle } from "./menuView";
import { $, esc, fail, money, switchHtml, toast, twoStep } from "./ui";

const BADGES: Badge[] = ["new", "hit", "spicy", "vegan", "seasonal"];

/** The side panel (a full-screen sheet on phones). */
function openPanel(title: string, html: string): HTMLElement {
  const panel = $("#panel");
  panel.innerHTML = `<div class="panel-head"><h2>${esc(title)}</h2><button type="button" class="icon" data-close aria-label="${esc(at("close"))}">✕</button></div><div class="panel-body">${html}</div>`;
  panel.hidden = false;
  panel.setAttribute("aria-label", title);
  document.body.classList.add("panel-open");
  requestAnimationFrame(() => panel.classList.add("is-open"));
  panel.querySelector<HTMLElement>("input, textarea, button:not([data-close])")?.focus();
  panel.querySelector("[data-close]")!.addEventListener("click", closePanel);
  return panel;
}

export function closePanel(): void {
  const panel = $("#panel");
  panel.classList.remove("is-open");
  document.body.classList.remove("panel-open");
  setTimeout(() => (panel.hidden = true), 200);
}

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !$("#panel").hidden && !document.querySelector("dialog[open]")) closePanel();
});

const field = (label: string, input: string) => `<label class="f"><span>${esc(label)}</span>${input}</label>`;

export function openItemEditor(pid: number, onSaved: () => void): void {
  const item = menuState.data!.items.find((i) => i.productId === pid);
  if (!item) return;
  const p = product(pid);
  const cat = menuState.data!.categories.find((c) => c.id === p?.categoryId);
  const placed = menuState.data!.items.filter((i) => i.sectionId && i.productId !== pid && i.visible);
  let photo = item.photo ?? null;
  let photoChanged = false;
  let noPoster = item.noPosterPhoto ?? false;
  let noPosterChanged = false;
  const posterSrc = p?.photo ? (p.photoSmall ?? p.photo) : null;

  const panel = openPanel(itemName(item), `
    <form class="ed" novalidate>
      <div class="ed-photo">
        <div class="ed-photo-prev"></div>
        <div class="ed-photo-btns">
          <label class="btn btn-sm">${esc(at("upload_photo"))}<input type="file" accept="image/*" hidden id="photoFile"></label>
          <button type="button" class="btn btn-sm btn-ghost" id="photoRemove"></button>
          <small class="ed-photo-note"></small>
        </div>
      </div>
      ${field(at("name_uk"), `<input class="input" name="title_uk" maxlength="80" placeholder="${esc(p?.name ?? "")}" value="${esc(item.title?.uk ?? "")}">`)}
      <div class="row2">
        ${field(at("name_en"), `<input class="input" name="title_en" maxlength="80" value="${esc(item.title?.en ?? "")}">`)}
        ${field(at("name_ru"), `<input class="input" name="title_ru" maxlength="80" value="${esc(item.title?.ru ?? "")}">`)}
      </div>
      ${field(at("desc_uk"), `<textarea class="input" name="desc_uk" rows="2" maxlength="400">${esc(item.description?.uk ?? "")}</textarea>`)}
      ${field(at("desc_en"), `<textarea class="input" name="desc_en" rows="2" maxlength="400">${esc(item.description?.en ?? "")}</textarea>`)}
      ${field(at("desc_ru"), `<textarea class="input" name="desc_ru" rows="2" maxlength="400">${esc(item.description?.ru ?? "")}</textarea>`)}
      <fieldset class="f"><legend>${esc(at("badges"))}</legend><div class="chips">${BADGES.map((b) => `<label class="chip"><input type="checkbox" name="badge" value="${b}" ${item.badges.includes(b) ? "checked" : ""}><span>${esc(at(`b_${b}` as AKey))}</span></label>`).join("")}</div></fieldset>
      <div class="row2">
        ${field(at("portion"), `<input class="input" name="portion" maxlength="20" placeholder="${esc(at("portion_ph"))}" value="${esc(item.portion ?? "")}">`)}
        ${field(at("section"), `<select class="input" name="sectionId"><option value="">${esc(at("no_section"))}</option>${menuState.data!.sections.map((s) => `<option value="${esc(s.id)}" ${s.id === item.sectionId ? "selected" : ""}>${esc(sectionTitle(s))}</option>`).join("")}</select>`)}
      </div>
      <div class="ed-switches">${switchHtml("visible", item.visible, at("visible"))}${switchHtml("soldOut", item.soldOut, at("sold_out"))}</div>
      <fieldset class="f"><legend>${esc(at("upsell"))}</legend>
        ${[0, 1, 2].map((k) => `<select class="input" name="upsell"><option value="">${esc(at("none"))}</option>${placed.map((i) => `<option value="${i.productId}" ${item.upsell[k] === i.productId ? "selected" : ""}>${esc(itemName(i))}</option>`).join("")}</select>`).join("")}
      </fieldset>
      <section class="ed-poster"><h3>${esc(at("from_poster"))}</h3>
        <dl>
          <dt>Poster</dt><dd>${esc(p?.name ?? "—")} <small>#${pid}</small></dd>
          <dt>${esc(at("category"))}</dt><dd>${esc(cat?.name ?? "—")}</dd>
          <dt>${esc(at("price"))}</dt><dd>${p ? Object.entries(p.spots).map(([spot, s]) => `${money(s.price)}${Object.keys(p.spots).length > 1 ? ` (spot ${spot})` : ""}${s.visible ? "" : " · " + esc(at("hidden_in_poster"))}`).join(", ") : "—"}</dd>
          ${p?.modifierGroups.length ? `<dt>${esc(at("modifiers"))}</dt><dd>${p.modifierGroups.map((g) => `<b>${esc(g.name)}</b> (${g.min}–${g.max}): ${g.options.map((o) => `${esc(o.name)}${o.price ? ` +${money(o.price)}` : ""}`).join(", ")}`).join("<br>")}</dd>` : ""}
        </dl>
      </section>
      <div class="panel-foot"><button type="submit" class="btn btn-primary">${esc(at("save"))}</button></div>
    </form>`);

  const form = panel.querySelector("form")!;
  const prev = panel.querySelector<HTMLElement>(".ed-photo-prev")!;
  const removeBtn = panel.querySelector<HTMLButtonElement>("#photoRemove")!;
  const note = panel.querySelector<HTMLElement>(".ed-photo-note")!;
  // Our photo wins; without it guests see Poster's photo unless the owner hid it.
  const renderPhoto = () => {
    const fromPoster = !photo && !noPoster && posterSrc;
    const src = photo?.url ?? (fromPoster ? posterSrc : null);
    prev.innerHTML = src ? `<img src="${esc(src)}" alt="">` : "📷";
    note.textContent = fromPoster ? at("poster_photo") : "";
    const label = photo ? at("remove_photo") : fromPoster ? at("hide_poster_photo") : noPoster && posterSrc ? at("restore_poster_photo") : "";
    removeBtn.textContent = label;
    removeBtn.hidden = !label;
  };
  renderPhoto();
  panel.querySelector<HTMLInputElement>("#photoFile")!.addEventListener("change", async (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    (e.target as HTMLInputElement).value = "";
    if (!file) return;
    const cropped = await cropPhoto(file).catch(() => null);
    if (!cropped) return;
    prev.innerHTML = `<span class="sk"></span>`;
    try {
      const { url } = await adminApi.uploadPhoto(cropped.data);
      photo = { url, blur: cropped.blur };
      photoChanged = true;
    } catch (err) {
      fail(err);
    }
    renderPhoto();
  });
  removeBtn.addEventListener("click", () => {
    if (photo) {
      photo = null;
      photoChanged = true;
    } else {
      noPoster = !noPoster;
      noPosterChanged = true;
    }
    renderPhoto();
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const s = (k: string) => String(fd.get(k) ?? "").trim();
    const patch: Record<string, unknown> = {
      title: { uk: s("title_uk"), en: s("title_en"), ru: s("title_ru") },
      description: { uk: s("desc_uk"), en: s("desc_en"), ru: s("desc_ru") },
      badges: fd.getAll("badge"),
      portion: s("portion"),
      sectionId: s("sectionId") || null,
      visible: form.querySelector<HTMLInputElement>('input[name="visible"]')!.checked,
      soldOut: form.querySelector<HTMLInputElement>('input[name="soldOut"]')!.checked,
      upsell: [...new Set(fd.getAll("upsell").map(Number).filter(Boolean))],
      ...(photoChanged ? { photo: photo ? { url: photo.url, ...(photo.blur ? { blur: photo.blur } : {}) } : null } : {}),
      ...(noPosterChanged ? { noPosterPhoto: noPoster } : {}),
    };
    const btn = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    btn.disabled = true;
    try {
      await adminApi.patchItem(pid, patch);
      toast(at("saved"));
      closePanel();
      onSaved();
    } catch (err) {
      fail(err);
    } finally {
      btn.disabled = false;
    }
  });
}

export function openSectionEditor(section: MenuSection | null, onSaved: () => void): void {
  const days = at("days").split(",");
  const sch = section?.schedule;
  const panel = openPanel(section ? sectionTitle(section) : at("add_section"), `
    <form class="ed" novalidate>
      <div class="row2">
        ${field(at("icon"), `<input class="input input-icon" name="icon" maxlength="8" value="${esc(section?.icon ?? "")}" placeholder="☕">`)}
        ${field(at("section_title_uk"), `<input class="input" name="uk" maxlength="40" required value="${esc(section?.title.uk ?? "")}">`)}
      </div>
      <div class="row2">
        ${field(at("section_title_en"), `<input class="input" name="en" maxlength="40" value="${esc(section?.title.en ?? "")}">`)}
        ${field(at("section_title_ru"), `<input class="input" name="ru" maxlength="40" value="${esc(section?.title.ru ?? "")}">`)}
      </div>
      <div class="ed-switches">${switchHtml("visible", section?.visible ?? true, at("visible"))}${switchHtml("hasSchedule", Boolean(sch), at("schedule"))}</div>
      <div class="ed-schedule" ${sch ? "" : "hidden"}>
        <div class="row2">
          ${field(at("from"), `<input class="input" type="time" name="from" value="${esc(sch?.from ?? "08:00")}">`)}
          ${field(at("to"), `<input class="input" type="time" name="to" value="${esc(sch?.to ?? "12:00")}">`)}
        </div>
        <div class="chips">${days.map((d, i) => `<label class="chip"><input type="checkbox" name="day" value="${i + 1}" ${!sch?.days?.length || sch.days.includes(i + 1) ? "checked" : ""}><span>${esc(d)}</span></label>`).join("")}</div>
      </div>
      <div class="panel-foot">
        ${section ? `<button type="button" class="btn btn-danger" id="delSection">${esc(at("delete"))}</button>` : ""}
        <button type="submit" class="btn btn-primary">${esc(at("save"))}</button>
      </div>
    </form>`);

  const form = panel.querySelector("form")!;
  const schedBox = panel.querySelector<HTMLElement>(".ed-schedule")!;
  form.querySelector<HTMLInputElement>('input[name="hasSchedule"]')!.addEventListener("change", (e) => (schedBox.hidden = !(e.target as HTMLInputElement).checked));
  const del = panel.querySelector<HTMLButtonElement>("#delSection");
  if (del && section)
    twoStep(del, async () => {
      try {
        await adminApi.deleteSection(section.id);
        closePanel();
        onSaved();
      } catch (err) {
        fail(err);
      }
    });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const s = (k: string) => String(fd.get(k) ?? "").trim();
    if (!s("uk")) return form.querySelector<HTMLInputElement>('input[name="uk"]')!.focus();
    const hasSchedule = form.querySelector<HTMLInputElement>('input[name="hasSchedule"]')!.checked;
    const chosen = fd.getAll("day").map(Number);
    try {
      await adminApi.saveSection({
        ...(section ? { id: section.id } : {}),
        title: { uk: s("uk"), ...(s("en") ? { en: s("en") } : {}), ...(s("ru") ? { ru: s("ru") } : {}) },
        ...(s("icon") ? { icon: s("icon") } : {}),
        visible: form.querySelector<HTMLInputElement>('input[name="visible"]')!.checked,
        schedule: hasSchedule ? { from: s("from"), to: s("to"), ...(chosen.length && chosen.length < 7 ? { days: chosen } : {}) } : null,
      } as Partial<MenuSection> & { title: MenuSection["title"] });
      toast(at("saved"));
      closePanel();
      onSaved();
    } catch (err) {
      fail(err);
    }
  });
}

