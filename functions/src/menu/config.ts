/** Non-secret QR menu switches from functions/.env (see .env.example). */
export interface QrConfig {
  /** "webhook" once the Poster developer app sends hooks; "polling" until then. */
  syncMode: "webhook" | "polling";
  /** Poster returns photo paths without a host. */
  photoHost: string;
  /** Online payment (monobank) — off until the owner confirms. */
  paymentsEnabled: boolean;
  /** Where guests open the menu; used in QR codes and payment redirects. */
  publicOrigin: string;
  /** Bucket for menu photos (private; served through /api/photos). */
  photoBucket: string;
  /** Poster account subdomain; when set, terminal requests from any other account are refused. */
  posterAccount?: string;
}

export function qrConfig(env: Record<string, string | undefined> = process.env): QrConfig {
  return {
    syncMode: env.POSTER_SYNC_MODE === "webhook" ? "webhook" : "polling",
    photoHost: env.POSTER_PHOTO_HOST || "https://joinposter.com",
    paymentsEnabled: env.PAYMENTS_ENABLED === "true",
    publicOrigin: (env.PUBLIC_ORIGIN || "https://donutsclub.kr.ua").replace(/\/$/, ""),
    photoBucket: env.MENU_PHOTO_BUCKET || env.SOCIAL_BUCKET || `${env.GCLOUD_PROJECT}-social`,
    ...(env.POSTER_ACCOUNT ? { posterAccount: env.POSTER_ACCOUNT.trim() } : {}),
  };
}
