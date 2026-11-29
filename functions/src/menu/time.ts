import type { OpeningHours, SectionSchedule } from "./model.js";

/** Pure and shared with the browser: the café runs on Kyiv time whatever the guest's phone says. */
const fmt = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Kyiv", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const DAYS: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

export function kyivClock(now: Date): { day: number; minutes: number } {
  const parts = Object.fromEntries(fmt.formatToParts(now).map((p) => [p.type, p.value]));
  return { day: DAYS[parts.weekday] ?? 1, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

export function toMinutes(hhmm: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
}

export const isHhmm = (v: string) => /^(([01]?\d|2[0-3]):[0-5]\d|24:00)$/.test(v);

export interface OpenState {
  open: boolean;
  /** "21:00" while open; the next opening ("07:15", with `nextDay` when it is not today) while closed. */
  until?: string;
  opensAt?: string;
  nextDay?: number;
}

export function openState(hours: OpeningHours, now: Date): OpenState {
  const { day, minutes } = kyivClock(now);
  const today = hours[String(day)];
  if (today && minutes >= toMinutes(today.open) && minutes < toMinutes(today.close)) return { open: true, until: today.close };
  if (today && minutes < toMinutes(today.open)) return { open: false, opensAt: today.open };
  for (let i = 1; i <= 7; i++) {
    const d = ((day - 1 + i) % 7) + 1;
    const h = hours[String(d)];
    if (h) return { open: false, opensAt: h.open, nextDay: d };
  }
  return { open: false };
}

export function sectionShown(schedule: SectionSchedule | undefined, now: Date): boolean {
  if (!schedule) return true;
  const { day, minutes } = kyivClock(now);
  if (schedule.days?.length && !schedule.days.includes(day)) return false;
  return minutes >= toMinutes(schedule.from) && minutes < toMinutes(schedule.to);
}
