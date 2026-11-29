/** Non-secret QR menu switches from functions/.env (see .env.example). */
export interface QrConfig {
  /** "webhook" once the Poster developer app sends hooks; "polling" until then. */
  syncMode: "webhook" | "polling";
  /** Poster returns photo paths without a host. */
  photoHost: string;
}

export function qrConfig(env: Record<string, string | undefined> = process.env): QrConfig {
  return {
    syncMode: env.POSTER_SYNC_MODE === "webhook" ? "webhook" : "polling",
    photoHost: env.POSTER_PHOTO_HOST || "https://joinposter.com",
  };
}
