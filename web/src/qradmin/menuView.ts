import Sortable from "sortablejs";
import type { AdminMenuData, MenuItem, MenuSection, PosterProduct } from "../../../functions/src/api/contract";
import { adminApi } from "./api";
import { openItemEditor, openSectionEditor } from "./editor";
import { adminLang, at } from "./i18n";
import { $, $$, esc, fail, money, switchHtml, toast, whenShort } from "./ui";

export const menuState = {
  data: null as AdminMenuData | null,
  selected: "__new" as string,
  query: "",
  role: "owner" as "owner" | "barista",
};

const NEW = "__new";
const DISMISSED = "__dismissed";

export function product(id: number): PosterProduct | undefined {
  return menuState.data?.products.find((p) => p.id === id);
}

export function sectionTitle(s: MenuSection): string {
  return (adminLang() === "ru" ? s.title.ru : undefined) || s.title.uk;
}

/** What guests see in the row: our photo, else Poster's small copy unless the owner hid it. */
export function rowPhoto(i: MenuItem): string | null {
  if (i.photo) return i.photo.url;
  const p = product(i.productId);
  return !i.noPosterPhoto && p?.photo ? (p.photoSmall ?? p.photo) : null;
}

export function itemName(i: MenuItem): string {
  return i.title?.uk || product(i.productId)?.name || `#${i.productId}`;
}

function spotPrice(p: PosterProduct | undefined): string {
  if (!p) return "";
  const spot = menuState.data?.settings.spotId ?? menuState.data?.spots[0]?.id;
  const s = spot ? p.spots[String(spot)] : Object.values(p.spots)[0];
  return s ? money(s.price) : "";
}

function itemsOf(sectionId: string): MenuItem[] {
  const items = menuState.data!.items;
  if (sectionId === NEW) return items.filter((i) => i.sectionId === null && !i.dismissed && !product(i.productId)?.deleted);
  if (sectionId === DISMISSED) return items.filter((i) => i.sectionId === null && i.dismissed);
  return items.filter((i) => i.sectionId === sectionId).sort((a, b) => a.order - b.order);
}

function searchItems(q: string): MenuItem[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return menuState.data!.items.filter((i) => {
    const hay = `${itemName(i)} ${product(i.productId)?.name ?? ""}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

function rowHtml(i: MenuItem, opts: { drag: boolean; newList: boolean; showSection?: boolean }): string {
  const p = product(i.productId);
  const owner = menuState.role === "owner";
  const renamed = i.title?.uk && p && i.title.uk !== p.name;
  const flags = [p?.deleted ? at("deleted_in_poster") : "", p?.hidden ? at("hidden_in_poster") : ""].filter(Boolean);
  const sec = opts.showSection && i.sectionId ? menuState.data!.sections.find((s) => s.id === i.sectionId) : null;
  const sections = menuState.data!.sections;
  return `<li class="m-item ${i.visible ? "" : "is-off"} ${i.soldOut ? "is-out" : ""}" data-pid="${i.productId}">
    ${opts.drag && owner ? `<span class="handle" aria-hidden="true">⋮⋮</span>` : ""}
    <button type="button" class="m-item-open" data-edit="${i.productId}" ${owner ? "" : "disabled"}>
      <span class="thumb">${rowPhoto(i) ? `<img src="${esc(rowPhoto(i)!)}" alt="" loading="lazy">` : ""}</span>
      <span class="m-item-text"><b>${esc(itemName(i))}</b>
        <small>${[renamed ? `Poster: ${esc(p!.name)}` : "", spotPrice(p), sec ? esc(sectionTitle(sec)) : "", ...flags.map((f) => `<em>${esc(f)}</em>`)].filter(Boolean).join(" · ")}</small></span>
    </button>
    <div class="m-item-ctl">
      ${
        opts.newList && owner
          ? `<select class="to-sec" data-pid="${i.productId}" aria-label="${esc(at("to_section"))}"><option value="">${esc(at("to_section"))}</option>${sections.map((s) => `<option value="${esc(s.id)}">${esc(s.icon ?? "")} ${esc(sectionTitle(s))}</option>`).join("")}</select>
             <button type="button" class="btn btn-sm" data-dismiss="${i.productId}">${esc(i.dismissed ? at("restore") : at("dismiss"))}</button>`
          : `${owner ? switchHtml("visible", i.visible, at("visible"), `data-pid="${i.productId}"`) : ""}${switchHtml("soldOut", i.soldOut, at("sold_out"), `data-pid="${i.productId}"`)}`
      }
    </div>
  </li>`;
}

function syncInfo(): string {
  const s = menuState.data!.sync;
  if (s.lastError) return `<span class="warn">${esc(at("sync_error", { e: s.lastError }))}</span>`;
  return esc(s.lastSyncAt ? at("synced_at", { t: whenShort(s.lastSyncAt) }) : at("never_synced"));
}

let sortables: Sortable[] = [];

export function renderMenu(root: HTMLElement): void {
  const d = menuState.data!;
  const owner = menuState.role === "owner";
  const sections = [...d.sections].sort((a, b) => a.order - b.order);
  if (menuState.selected !== NEW && menuState.selected !== DISMISSED && !sections.some((s) => s.id === menuState.selected)) menuState.selected = sections[0]?.id ?? NEW;
  if (!owner && (menuState.selected === NEW || menuState.selected === DISMISSED)) menuState.selected = sections[0]?.id ?? NEW;
  const sel = menuState.selected;
  const q = menuState.query.trim();
  const current = sections.find((s) => s.id === sel);
  const list = q ? searchItems(q) : itemsOf(sel);
  const newCount = itemsOf(NEW).length;

  root.innerHTML = `
    <div class="m-bar">
      ${owner ? `<div class="m-sync"><button type="button" class="btn" id="syncBtn">${esc(at("sync"))}</button><small id="syncInfo">${syncInfo()}</small></div>` : ""}
      <input type="search" id="itemSearch" class="input" placeholder="${esc(at("search"))}" value="${esc(menuState.query)}">
      <a class="btn" href="/menu" target="_blank" rel="noopener">${esc(at("preview"))} ↗</a>
    </div>
    <div class="m-grid">
      <aside class="m-side">
        ${owner ? `<button type="button" class="m-sec m-sec-new ${sel === NEW && !q ? "is-active" : ""}" data-sec="${NEW}">✨ ${esc(at("new_from_poster"))}${newCount ? `<span class="count count-hot">${newCount}</span>` : ""}</button>` : ""}
        <ul class="m-secs" id="secList">
          ${sections
            .map(
              (s) => `<li class="m-sec ${s.id === sel && !q ? "is-active" : ""} ${s.visible ? "" : "is-off"}" data-id="${esc(s.id)}" data-drop-section="${esc(s.id)}">
              ${owner ? `<span class="handle" aria-hidden="true">⋮⋮</span>` : ""}
              <button type="button" data-sec="${esc(s.id)}">${s.icon ? `<span aria-hidden="true">${esc(s.icon)}</span> ` : ""}${esc(sectionTitle(s))}${s.schedule ? ` <small>⏱ ${esc(s.schedule.from)}–${esc(s.schedule.to)}</small>` : ""}<span class="count">${itemsOf(s.id).length}</span></button>
            </li>`,
            )
            .join("")}
        </ul>
        ${owner ? `<button type="button" class="btn btn-ghost btn-sm" id="addSection">+ ${esc(at("add_section"))}</button>${itemsOf(NEW).length ? `<button type="button" class="btn btn-ghost btn-sm" id="fromPoster" title="${esc(at("from_poster_hint"))}">${esc(at("from_poster_cats"))}</button>` : ""}<button type="button" class="m-sec m-sec-dim ${sel === DISMISSED && !q ? "is-active" : ""}" data-sec="${DISMISSED}">${esc(at("dismissed"))}<span class="count">${itemsOf(DISMISSED).length}</span></button>` : ""}
      </aside>
      <section class="m-main" aria-live="polite">
        <header class="m-main-head">
          <h2>${q ? `🔎 ${esc(q)}` : sel === NEW ? esc(at("new_from_poster")) : sel === DISMISSED ? esc(at("dismissed")) : current ? `${esc(current.icon ?? "")} ${esc(sectionTitle(current))}` : ""}</h2>
          ${current && !q && owner ? `<button type="button" class="btn btn-sm" id="editSection">${esc(at("edit_section"))}</button>` : ""}
        </header>
        ${sel === NEW && !q ? `<p class="m-hint">${esc(at("new_hint"))}</p>` : ""}
        ${list.length ? "" : `<p class="m-empty">${esc(current ? at("empty_section") : "—")}</p>`}
        <ul class="m-items" id="itemList">${list.map((i) => rowHtml(i, { drag: !q && sel !== DISMISSED, newList: !q && (sel === NEW || sel === DISMISSED), showSection: Boolean(q) })).join("")}</ul>
      </section>
    </div>`;

  bind(root);
}

async function reload(root: HTMLElement): Promise<void> {
  menuState.data = await adminApi.menu();
  renderMenu(root);
}

function patchLocal(pid: number, patch: Partial<MenuItem>): void {
  const i = menuState.data!.items.find((x) => x.productId === pid);
  if (i) Object.assign(i, patch);
}

async function moveToSection(root: HTMLElement, pid: number, sectionId: string): Promise<void> {
  try {
    const item = await adminApi.patchItem(pid, { sectionId, dismissed: false, visible: true });
    patchLocal(pid, item);
    toast(at("saved"));
  } catch (e) {
    fail(e);
  }
  await reload(root);
}

/** While an item is dragged, the section under the pointer lights up as a drop target. */
function trackDropTarget(on: boolean): void {
  const move = (e: Event) => {
    const pt = "touches" in e ? (e as TouchEvent).touches[0] : (e as PointerEvent);
    if (!pt) return;
    const target = document.elementFromPoint(pt.clientX, pt.clientY)?.closest<HTMLElement>("[data-drop-section]");
    $$("[data-drop-section]").forEach((el) => el.classList.toggle("is-drop", el === target));
  };
  if (on) {
    document.addEventListener("dragover", move);
    document.addEventListener("pointermove", move);
    document.addEventListener("touchmove", move, { passive: true });
    (trackDropTarget as unknown as { off?: () => void }).off = () => {
      document.removeEventListener("dragover", move);
      document.removeEventListener("pointermove", move);
      document.removeEventListener("touchmove", move);
      $$("[data-drop-section]").forEach((el) => el.classList.remove("is-drop"));
    };
  } else (trackDropTarget as unknown as { off?: () => void }).off?.();
}

function dropSectionAt(evt: Sortable.SortableEvent): string | null {
  const oe = (evt as unknown as { originalEvent?: Event }).originalEvent;
  if (!oe) return null;
  const pt = "changedTouches" in oe ? (oe as TouchEvent).changedTouches[0] : (oe as MouseEvent);
  const el = document.elementFromPoint(pt.clientX, pt.clientY)?.closest<HTMLElement>("[data-drop-section]");
  return el?.dataset.dropSection ?? null;
}

function bind(root: HTMLElement): void {
  sortables.forEach((s) => s.destroy());
  sortables = [];
  const owner = menuState.role === "owner";
  const sel = menuState.selected;

  root.querySelectorAll<HTMLElement>("[data-sec]").forEach((b) =>
    b.addEventListener("click", () => {
      menuState.selected = b.dataset.sec!;
      menuState.query = "";
      renderMenu(root);
    }),
  );
  $("#itemSearch", root).addEventListener("input", (e) => {
    menuState.query = (e.target as HTMLInputElement).value;
    const pos = (e.target as HTMLInputElement).selectionStart;
    renderMenu(root);
    const input = $<HTMLInputElement>("#itemSearch", root);
    input.focus();
    input.setSelectionRange(pos, pos);
  });

  root.querySelector("#syncBtn")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget as HTMLButtonElement;
    btn.disabled = true;
    btn.textContent = at("syncing");
    try {
      const r = await adminApi.sync();
      toast(at("sync_done", { n: r.products ?? 0, c: r.changed ?? 0, a: r.added ?? 0 }));
    } catch (err) {
      fail(err);
    }
    await reload(root);
  });
  root.querySelector("#addSection")?.addEventListener("click", () => openSectionEditor(null, () => reload(root)));
  root.querySelector<HTMLButtonElement>("#fromPoster")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget as HTMLButtonElement;
    btn.disabled = true;
    try {
      const r = await adminApi.sectionsFromPoster();
      toast(at("from_poster_done", { s: r.sections, n: r.items }));
    } catch (err) {
      fail(err);
    }
    await reload(root);
  });
  root.querySelector("#editSection")?.addEventListener("click", () => {
    const s = menuState.data!.sections.find((x) => x.id === sel);
    if (s) openSectionEditor(s, () => reload(root));
  });

  const list = $("#itemList", root);
  list.addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    const edit = t.closest<HTMLElement>("[data-edit]");
    if (edit && owner) return openItemEditor(Number(edit.dataset.edit), () => reload(root));
    const dis = t.closest<HTMLButtonElement>("[data-dismiss]");
    if (dis) {
      const pid = Number(dis.dataset.dismiss);
      const item = menuState.data!.items.find((i) => i.productId === pid)!;
      void adminApi
        .patchItem(pid, { dismissed: !item.dismissed })
        .then(() => reload(root))
        .catch(fail);
    }
  });
  list.addEventListener("change", (e) => {
    const t = e.target as HTMLInputElement | HTMLSelectElement;
    if (t.classList.contains("to-sec") && t.value) return void moveToSection(root, Number(t.dataset.pid), t.value);
    const sw = t.closest<HTMLElement>(".sw");
    if (!sw) return;
    const pid = Number(sw.dataset.pid);
    const patch = { [t.name]: (t as HTMLInputElement).checked };
    patchLocal(pid, patch);
    t.closest(".m-item")?.classList.toggle(t.name === "visible" ? "is-off" : "is-out", t.name === "visible" ? !(t as HTMLInputElement).checked : (t as HTMLInputElement).checked);
    adminApi.patchItem(pid, patch).then(
      () => toast(at("saved")),
      (err) => {
        (t as HTMLInputElement).checked = !(t as HTMLInputElement).checked;
        fail(err);
      },
    );
  });

  if (!owner) return;
  sortables.push(
    Sortable.create($("#secList", root), {
      handle: ".handle",
      animation: 160,
      onEnd: () => {
        const ids = $$<HTMLElement>("#secList > li", root).map((li) => li.dataset.id!);
        adminApi.orderSections(ids).then(() => toast(at("saved")), fail);
        ids.forEach((id, i) => {
          const s = menuState.data!.sections.find((x) => x.id === id);
          if (s) s.order = i;
        });
      },
    }),
  );
  if (menuState.query || sel === DISMISSED) return;
  sortables.push(
    Sortable.create(list, {
      handle: ".handle",
      animation: 160,
      sort: sel !== NEW,
      forceFallback: true,
      fallbackOnBody: true,
      onStart: () => trackDropTarget(true),
      onEnd: (evt) => {
        trackDropTarget(false);
        const pid = Number((evt.item as HTMLElement).dataset.pid);
        const target = dropSectionAt(evt);
        if (target && target !== sel) return void moveToSection(root, pid, target);
        if (sel === NEW) return;
        const ids = $$<HTMLElement>("#itemList > li", root).map((li) => Number(li.dataset.pid));
        adminApi.orderItems(sel, ids).then(() => toast(at("saved")), fail);
        ids.forEach((id, i) => patchLocal(id, { order: i }));
      },
    }),
  );
}

export async function showMenu(root: HTMLElement): Promise<void> {
  root.innerHTML = `<div class="skel-list"><span class="sk"></span><span class="sk"></span><span class="sk"></span></div>`;
  try {
    await reload(root);
  } catch (e) {
    fail(e);
  }
}
