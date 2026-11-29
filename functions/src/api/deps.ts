import type { QrConfig } from "../menu/config.js";
import type { PaymentProvider } from "../payments/provider.js";
import type { PosterMenuApi } from "../poster/types.js";
import type { PosterEventStore } from "../poster/events.js";
import type { PhotoStore, QrStore } from "./store.js";

export type Log = (level: "info" | "warn" | "error", message: string, data: Record<string, unknown>) => void;

export interface QrDeps {
  store: QrStore;
  events: PosterEventStore;
  poster: PosterMenuApi;
  photos: PhotoStore;
  config: QrConfig;
  /** Poster developer app secret; empty until the app exists, and then every hook is refused. */
  posterAppSecret: string;
  /** Verifies a Firebase App Check token; absent where App Check is off (local e2e). */
  verifyAppCheck?: (token: string) => Promise<boolean>;
  payments?: PaymentProvider;
  now: () => Date;
  log: Log;
  /** Random ids (injectable for tests). */
  randomId: (bytes: number) => string;
}
