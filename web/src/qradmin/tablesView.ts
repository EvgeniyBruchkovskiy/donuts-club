import QRCode from "qrcode";
import type { AdminTable } from "../../../functions/src/api/contract";
import { adminApi } from "./api";
import { at } from "./i18n";
import { menuState } from "./menuView";
import { $, esc, fail, switchHtml, toast, twoStep } from "./ui";

let tables: AdminTable[] = [];

const qrSvg = (url: string) => QRCode.toString(url, { type: "svg", margin: 1, errorCorrectionLevel: "M", color: { dark: "#000000", light: "#ffffff" } });

function download(name: string, href: string): void {
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  a.click();
}

async function row(t: AdminTable): Promise<string> {
  return `<li class="t-card ${t.active ? "" : "is-off"}" data-id="${esc(t.id)}">
    <div class="t-qr">${await qrSvg(t.url)}</div>
    <div class="t-main">
      <input class="input t-name" value="${esc(t.name)}" maxlength="30" aria-label="${esc(at("table_name"))}">
      <a class="t-url" href="${esc(t.url)}" target="_blank" rel="noopener">${esc(t.url.replace(/^https?:\/\//, ""))}</a>
      <div class="t-actions">
        ${switchHtml("active", t.active, at("active"))}
        <button type="button" class="btn btn-sm" data-copy>${esc(at("copy_link"))}</button>
        <button type="button" class="btn btn-sm" data-png>${esc(at("download_png"))}</button>
        <button type="button" class="btn btn-sm" data-svg>${esc(at("download_svg"))}</button>
        <button type="button" class="btn btn-sm" data-reissue>${esc(at("reissue"))}</button>
        <button type="button" class="btn btn-sm btn-danger" data-delete>${esc(at("delete"))}</button>
      </div>
    </div>
  </li>`;
}

async function render(root: HTMLElement): Promise<void> {
  const list = $("#tList", root);
  list.innerHTML = tables.length ? (await Promise.all(tables.map(row))).join("") : `<li class="m-empty">${esc(at("no_tables"))}</li>`;
  list.querySelectorAll<HTMLElement>(".t-card").forEach((li) => {
    const t = tables.find((x) => x.id === li.dataset.id)!;
    twoStep(li.querySelector<HTMLButtonElement>("[data-reissue]")!, () => void act(root, adminApi.reissueTable(t.id)));
    twoStep(li.querySelector<HTMLButtonElement>("[data-delete]")!, () => void act(root, adminApi.deleteTable(t.id)));
    li.querySelector("[data-copy]")!.addEventListener("click", () => navigator.clipboard.writeText(t.url).then(() => toast(at("copied")), fail));
    li.querySelector("[data-svg]")!.addEventListener("click", async () => download(`qr-${t.name}.svg`, `data:image/svg+xml;charset=utf-8,${encodeURIComponent(await qrSvg(t.url))}`));
    li.querySelector("[data-png]")!.addEventListener("click", async () => download(`qr-${t.name}.png`, await QRCode.toDataURL(t.url, { width: 1024, margin: 2, errorCorrectionLevel: "M" })));
    li.querySelector<HTMLInputElement>('input[name="active"]')!.addEventListener("change", (e) => void act(root, adminApi.updateTable(t.id, { active: (e.target as HTMLInputElement).checked })));
    li.querySelector<HTMLInputElement>(".t-name")!.addEventListener("change", (e) => {
      const name = (e.target as HTMLInputElement).value.trim();
      if (name) void act(root, adminApi.updateTable(t.id, { name }));
    });
  });
}

async function act(root: HTMLElement, p: Promise<unknown>): Promise<void> {
  try {
    await p;
    toast(at("saved"));
  } catch (e) {
    fail(e);
  }
  tables = await adminApi.tables().catch(() => tables);
  await render(root);
}

/** A4 sheet of stickers: logo, table name, QR — printed straight from the browser (or saved as PDF). */
async function printStickers(): Promise<void> {
  const logo = menuState.data?.settings.logoUrl ?? "/img/logofull.webp";
  const name = menuState.data?.settings.name ?? "DONUTS CLUB";
  const sheet = $("#printSheet");
  const active = tables.filter((t) => t.active);
  sheet.innerHTML = (
    await Promise.all(
      active.map(
        async (t) => `<div class="sticker"><img src="${esc(logo)}" alt=""><p class="st-brand">${esc(name)}</p><div class="st-qr">${await qrSvg(t.url)}</div><p class="st-table">${esc(t.name)}</p><p class="st-cta">${esc(at("scan_to_order"))}<br><small>Scan to order</small></p></div>`,
      ),
    )
  ).join("");
  await Promise.all([...sheet.querySelectorAll("img")].map((img) => (img.complete ? null : new Promise((r) => (img.onload = img.onerror = r)))));
  window.print();
}

export async function showTables(root: HTMLElement): Promise<void> {
  root.innerHTML = `
    <p class="m-hint">${esc(at("tables_note"))}</p>
    <form class="m-bar" id="tAdd">
      <input class="input" name="name" placeholder="${esc(at("table_ph"))}" maxlength="30" required aria-label="${esc(at("table_name"))}">
      <button class="btn btn-primary">${esc(at("add_table"))}</button>
      <button type="button" class="btn" id="tPrint">🖨 ${esc(at("print"))}</button>
    </form>
    <ul class="t-list" id="tList"><li class="skel-list"><span class="sk"></span></li></ul>`;
  $("#tAdd", root).addEventListener("submit", (e) => {
    e.preventDefault();
    const input = (e.target as HTMLFormElement).elements.namedItem("name") as HTMLInputElement;
    const name = input.value.trim();
    if (!name) return;
    input.value = "";
    void act(root, adminApi.createTable(name));
  });
  $("#tPrint", root).addEventListener("click", () => void printStickers());
  try {
    tables = await adminApi.tables();
    if (!menuState.data) menuState.data = await adminApi.menu();
  } catch (e) {
    fail(e);
  }
  await render(root);
}
