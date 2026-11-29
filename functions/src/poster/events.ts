import { MENU_OBJECTS, ORDER_OBJECTS, type PosterWebhook } from "./webhook.js";

export type EventStatus = "done" | "ignored" | "failed";

/** posterEvents/{key}: one doc per webhook delivery — the dedupe journal and the processing queue. */
export interface PosterEventStore {
  /** False when this delivery was already recorded (a Poster retry). */
  recordEvent(key: string, hook: PosterWebhook, now: Date): Promise<boolean>;
  finishEvent(key: string, status: EventStatus, now: Date, error?: string): Promise<void>;
}

export interface EventDeps {
  events: PosterEventStore;
  syncMenu: () => Promise<unknown>;
  /** Wired up with the orders module; until then order hooks are only journaled. */
  onOrderEvent?: (hook: PosterWebhook) => Promise<void>;
  now: () => Date;
  log: (level: "info" | "warn" | "error", message: string, data: Record<string, unknown>) => void;
}

export async function processPosterEvent(key: string, hook: PosterWebhook, deps: EventDeps): Promise<EventStatus> {
  let status: EventStatus = "ignored";
  try {
    if (MENU_OBJECTS.has(hook.object)) {
      await deps.syncMenu();
      status = "done";
    } else if (ORDER_OBJECTS.has(hook.object) && deps.onOrderEvent) {
      await deps.onOrderEvent(hook);
      status = "done";
    }
    await deps.events.finishEvent(key, status, deps.now());
    return status;
  } catch (err) {
    const error = err instanceof Error ? err.name : "unknown";
    deps.log("error", "poster event failed", { object: hook.object, action: hook.action, error });
    await deps.events.finishEvent(key, "failed", deps.now(), error);
    return "failed";
  }
}
