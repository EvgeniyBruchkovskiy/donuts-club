export type ProjectorMode = "idle" | "ps" | "kino";
export type Ps4State = "awake" | "standby" | "offline" | "unknown";

export type ProjectorAccess = "all" | "tvall" | "tv";
export type ProjectorProblem = "megogo_loading" | "megogo_closed" | "megogo_signed_out" | "megogo_profile";

export interface ProjectorView {
  online: boolean;
  access?: ProjectorAccess;
  pult?: number;
  status: { mode: ProjectorMode; ps4: Ps4State; idleIn: number; ageSec: number; problem?: ProjectorProblem } | null;
  command: { mode: ProjectorMode; seq: number; ageSec: number } | null;
}

export interface Pending {
  seq: number;
  sentAt: number;
}

export const POLL_MS = 3_000;
export const PENDING_POLL_MS = 1_500;
export const IDLE_PAUSE_MS = 5 * 60_000;
export const SLOW_SWITCH_MS = 20_000;

export const MODE_LABEL: Record<ProjectorMode, string> = {
  idle: "Очікування",
  ps: "PlayStation 4",
  kino: "Телебачення",
};

export const PROBLEM_TEXT: Record<ProjectorProblem, string> = {
  megogo_loading: "MEGOGO дуже довго завантажується. Перевірте інтернет у кафе; якщо не допоможе — вимкніть і увімкніть проектор.",
  megogo_closed: "MEGOGO не відкрився. Натисніть «Телебачення» ще раз; якщо не допоможе — перезапустіть проектор.",
  megogo_signed_out: "MEGOGO вийшов з акаунта. Увійдіть у MEGOGO на проекторі звичайним пультом.",
  megogo_profile: "MEGOGO просить вибрати профіль. Оберіть «DONUTS» звичайним пультом проектора.",
};

export function problemText(view: ProjectorView): string {
  const problem = view.online ? view.status?.problem : undefined;
  return problem ? PROBLEM_TEXT[problem] ?? "" : "";
}

export const PS4_LABEL: Record<Ps4State, string> = {
  awake: "увімкнена",
  standby: "у режимі спокою",
  offline: "вимкнена або не в мережі",
  unknown: "невідомо",
};

export function isProjectorView(v: unknown): v is ProjectorView {
  return typeof v === "object" && v !== null && "online" in v && "status" in v && "command" in v;
}

export function pultText(users: number): string {
  if (users <= 0) return "Зараз ніхто не керує. Одночасно можуть двоє гостей; телефон звільняє пульт після 5 хвилин без натискань.";
  if (users === 1) return "Зараз керує 1 гість. Може приєднатися ще один.";
  return "Зараз керують 2 гості — більше не пустить. «Звільнити пульт», якщо хтось просить, а пульт зайнятий.";
}

export function idleText(idleIn: number): string {
  if (idleIn <= 0) return "";
  return `Повернеться в очікування через ${Math.max(1, Math.ceil(idleIn / 60))} хв`;
}

export function agoText(sec: number): string {
  if (sec < 60) return "щойно";
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min} хв тому`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} год тому`;
  return `${Math.floor(h / 24)} дн тому`;
}

export function offlineText(view: ProjectorView): string {
  if (view.online) return "";
  if (!view.status) return "Проектор офлайн: ще жодного разу не виходив на зв’язок.";
  return `Проектор офлайн, останній зв’язок ${agoText(view.status.ageSec)}.`;
}

export function switchState(view: ProjectorView, pending: Pending, nowMs: number): "done" | "waiting" | "slow" {
  const { status, command } = view;
  if (!command || command.seq > pending.seq) return "done";
  if (command.seq === pending.seq) {
    if (status && status.mode === command.mode && status.ageSec <= command.ageSec) return "done";
    if (!view.online) return "slow";
  }
  return nowMs - pending.sentAt >= SLOW_SWITCH_MS ? "slow" : "waiting";
}

export function runningSwitch(view: ProjectorView, nowMs: number): (Pending & { mode: ProjectorMode }) | null {
  const { command } = view;
  if (!command) return null;
  const pending = { mode: command.mode, seq: command.seq, sentAt: nowMs - command.ageSec * 1000 };
  return switchState(view, pending, nowMs) === "waiting" ? pending : null;
}
