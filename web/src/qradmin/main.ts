import "./admin.css";
import { adminApi, AdminFailure, whenUnauthorized } from "./api";
import { closePanel } from "./editor";
import { adminLang, at, initAdminLang, setAdminLang, type AdminLang } from "./i18n";
import { menuState, showMenu } from "./menuView";
import { startOrderAlert, stopOrderAlert } from "./orderAlert";
import { showOrders } from "./ordersView";
import { showSettings } from "./settingsView";
import { showTables } from "./tablesView";
import { $, $$, esc, failText } from "./ui";

type View = "menu" | "orders" | "tables" | "settings";
const OWNER_ONLY: View[] = ["tables", "settings"];

function currentView(): View {
  const h = location.hash.slice(1) as View;
  const allowed: View[] = menuState.role === "owner" ? ["menu", "orders", "tables", "settings"] : ["menu", "orders"];
  return allowed.includes(h) ? h : "menu";
}

function renderShell(): void {
  document.title = `${at("title")} — DONUTS CLUB`;
  $("#nav").innerHTML = (["menu", "orders", "tables", "settings"] as View[])
    .filter((v) => menuState.role === "owner" || !OWNER_ONLY.includes(v))
    .map((v) => `<a href="#${v}" data-view="${v}">${esc(at(`tab_${v}`))}</a>`)
    .join("");
  $("#who").textContent = document.body.dataset.login ?? "";
  $("#logoutBtn").textContent = at("sign_out");
  $("#langSel").innerHTML = (["uk", "ru"] as AdminLang[]).map((l) => `<option value="${l}" ${l === adminLang() ? "selected" : ""}>${l === "uk" ? "UA" : "RU"}</option>`).join("");
}

function route(): void {
  const v = currentView();
  closePanel();
  $$<HTMLAnchorElement>("#nav a").forEach((a) => (a.dataset.view === v ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  const root = $("#view");
  if (v === "menu") void showMenu(root);
  else if (v === "orders") showOrders(root);
  else if (v === "tables") void showTables(root);
  else void showSettings(root);
}

function showLogin(message?: string): void {
  stopOrderAlert();
  $("#shell").hidden = true;
  $("#loginView").hidden = false;
  $("#loginTitle").textContent = at("title");
  $("#loginLabel").textContent = at("login");
  $("#passLabel").textContent = at("password");
  $("#loginBtn").textContent = at("sign_in");
  const err = $("#loginError");
  err.textContent = message ?? "";
  err.hidden = !message;
  $<HTMLInputElement>("#loginInput").focus();
}

function enter(login: string, role: "owner" | "barista"): void {
  document.body.dataset.login = login;
  menuState.role = role;
  $("#loginView").hidden = true;
  $("#shell").hidden = false;
  renderShell();
  route();
  startOrderAlert();
}

$("#loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $<HTMLButtonElement>("#loginBtn");
  btn.disabled = true;
  try {
    const me = await adminApi.login($<HTMLInputElement>("#loginInput").value, $<HTMLInputElement>("#passInput").value);
    $<HTMLInputElement>("#passInput").value = "";
    enter(me.login, me.role);
  } catch (err) {
    showLogin(err instanceof AdminFailure && err.status === 401 ? at("bad_login") : failText(err));
  } finally {
    btn.disabled = false;
  }
});

$("#logoutBtn").addEventListener("click", async () => {
  await adminApi.logout().catch(() => undefined);
  showLogin();
});

$("#langSel").addEventListener("change", (e) => {
  setAdminLang((e.target as HTMLSelectElement).value as AdminLang);
  renderShell();
  route();
});

whenUnauthorized(() => showLogin());
window.addEventListener("hashchange", route);

initAdminLang();
adminApi.me().then(
  (me) => enter(me.login, me.role),
  () => showLogin(),
);
