import { Timestamp, type Firestore } from "firebase-admin/firestore";
import type { EventStatus, PosterEventStore } from "./events.js";
import type { PosterWebhook } from "./webhook.js";

/** Kept two weeks (a Firestore TTL policy on `expiresAt` cleans them up), longer than Poster's 2-day retries. */
const KEEP_MS = 14 * 24 * 3600_000;

export class FirestoreEventStore implements PosterEventStore {
  constructor(private readonly db: Firestore) {}

  async recordEvent(key: string, hook: PosterWebhook, now: Date): Promise<boolean> {
    try {
      await this.db.doc(`posterEvents/${key}`).create({
        ...hook,
        status: "new",
        receivedAt: Timestamp.fromDate(now),
        expiresAt: Timestamp.fromMillis(now.getTime() + KEEP_MS),
      });
      return true;
    } catch (err) {
      if ((err as { code?: number }).code === 6) return false; // ALREADY_EXISTS
      throw err;
    }
  }

  async finishEvent(key: string, status: EventStatus, now: Date, error?: string): Promise<void> {
    await this.db.doc(`posterEvents/${key}`).set({ status, finishedAt: Timestamp.fromDate(now), ...(error ? { error } : {}) }, { merge: true });
  }
}
