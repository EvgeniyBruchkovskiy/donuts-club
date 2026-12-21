import "../styles/main.css";
import "../styles/account.css";
import "../styles/pult.css";
import { httpsCallable } from "firebase/functions";
import { functions } from "../lib/firebaseApp";
import { remoteMessage } from "./message";

type Input = { key: string } | { text: string } | Record<string, never>;
type Req = ({ key: string } | { text: string } | object) & { client: string };

type Ready = { ready: true; access?: "all" | "tvall" | "tv"; problem?: string | null; busy?: boolean };

const call = httpsCallable<Req, Ready>(functions, "remoteAction");
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const REPEAT_DELAY_MS = 450;
const REPEAT_MS = 280;
const MAX_QUEUE = 6;
const CLIENT_KEY = "dc-pult-client";

function clientId(): string {
  try {
    const saved = localStorage.getItem(CLIENT_KEY);
    if (saved && /^[A-Za-z0-9_-]{10,40}$/.test(saved)) return saved;
    const made = crypto.randomUUID();
    localStorage.setItem(CLIENT_KEY, made);
    return made;
  } catch {
    return `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  }
}

const client = clientId();

let queue: Promise<void> = Promise.resolve();
let pending = 0;

function setState(state: "wait" | "ready" | "busy" | "error", text: string) {
  $("puState").dataset.state = state;
  $("puStateText").textContent = text;
}

const READY = "Пульт підключено — керуйте ТБ на екрані";
const READY_TV = "Пульт підключено — перемикайте телеканали стрілками";
const TROUBLE = "На проекторі щось пішло не так — попросіть баристу допомогти";
const BUSY = "Пультом зараз користуються двоє гостей. Він звільниться через 5 хвилин без натискань — або попросіть баристу.";

function applyReady(data: Ready) {
  const tvOnly = data.access === "tv" || data.access === "tvall";
  $("puSearch").hidden = tvOnly;
  if (data.problem) setState("error", TROUBLE);
  else if (data.busy) setState("busy", BUSY);
  else setState("ready", tvOnly ? READY_TV : READY);
}

function send(payload: Input, droppable = false): Promise<boolean> {
  if (droppable && pending >= MAX_QUEUE) return Promise.resolve(false);
  pending++;
  const result = queue.then(async () => {
    try {
      const { data } = await call({ ...payload, client });
      applyReady(data);
      return true;
    } catch (err) {
      const text = remoteMessage(err);
      setState(text.startsWith("Пультом зараз") ? "busy" : "error", text);
      return false;
    } finally {
      pending--;
    }
  });
  queue = result.then(() => undefined);
  return result;
}

function buzz() {
  if ("vibrate" in navigator) navigator.vibrate(12);
}

for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-key]")) {
  const key = btn.dataset.key!;
  const repeat = btn.hasAttribute("data-repeat");
  let delay: number | undefined;
  let timer: number | undefined;
  const stop = () => {
    window.clearTimeout(delay);
    window.clearInterval(timer);
    delay = timer = undefined;
    btn.classList.remove("is-down");
  };
  btn.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    btn.classList.add("is-down");
    buzz();
    void send({ key });
    if (repeat) delay = window.setTimeout(() => (timer = window.setInterval(() => void send({ key }, true), REPEAT_MS)), REPEAT_DELAY_MS);
  });
  for (const ev of ["pointerup", "pointercancel", "pointerleave"] as const) btn.addEventListener(ev, stop);
  btn.addEventListener("click", (e) => {
    if (e.detail === 0) void send({ key });
  });
  btn.addEventListener("contextmenu", (e) => e.preventDefault());
}

const input = $<HTMLInputElement>("puText");
const sendBtn = $<HTMLButtonElement>("puSend");
$("puSearch").addEventListener("submit", async (e) => {
  e.preventDefault();
  const text = input.value.trim();
  if (!text) return input.focus();
  sendBtn.disabled = true;
  if (await send({ text })) {
    input.value = "";
    input.blur();
  }
  sendBtn.disabled = false;
});

function check() {
  void send({});
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") check();
});
check();
