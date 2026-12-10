import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";
import { setGlobalOptions } from "firebase-functions/v2";
import { HttpsError, onCall, onRequest, type CallableRequest } from "firebase-functions/v2/https";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { onDocumentCreated } from "firebase-functions/v2/firestore";
import * as logger from "firebase-functions/logger";
import { defineSecret } from "firebase-functions/params";
import { MSG, UserError } from "./errors.js";
import { FirestoreStore } from "./firestoreStore.js";
import { getMyLoyalty as getMyLoyaltyImpl, type Deps } from "./loyalty.js";
import { normalizePhone } from "./phone.js";
import { PosterClient, PosterError } from "./poster/client.js";
import { runBirthdayBonuses } from "./bonus/birthday.js";
import { runLevelUps } from "./bonus/levels.js";
import { gameClaim as gameClaimImpl, gameStart as gameStartImpl } from "./bonus/game.js";
import { ipKey, publicReviews as publicReviewsImpl, staffAction as staffActionImpl, submitFeedback as submitFeedbackImpl, type FeedbackDeps } from "./feedback.js";
import { registerMe as registerMeImpl } from "./register.js";
import { remoteAction as remoteActionImpl } from "./remote.js";
import { randomBytes } from "node:crypto";
import { getAppCheck } from "firebase-admin/app-check";
import { BucketPhotoStore } from "./api/bucketPhotoStore.js";
import type { QrDeps } from "./api/deps.js";
import { FirestoreQrStore } from "./api/firestoreQrStore.js";
import { handleApi } from "./api/router.js";
import { qrConfig } from "./menu/config.js";
import { shouldScheduledSync, syncMenu, syncMenuWhenFree } from "./menu/sync.js";
import { kyivClock } from "./menu/time.js";
import { handleOrderEvent, watchOrders } from "./orders/service.js";
import { MonobankProvider } from "./payments/monobank.js";
import { processPosterEvent } from "./poster/events.js";
import { FirestoreEventStore } from "./poster/firestoreEventStore.js";
import type { PosterWebhook } from "./poster/webhook.js";
import { BucketMediaStore, FirestoreSocialStore } from "./social/firestoreSocialStore.js";
import { accountApi, instagramApi, threadsApi } from "./social/meta.js";
import { runSocialTick, type SocialDeps } from "./social/publisher.js";
import { ApnsSender, type PushMessage } from "./social/push.js";
import { salesSummary } from "./social/sales.js";
import { socialAction as socialActionImpl } from "./social/service.js";
import { handleApprovalUpdate, TelegramApproval, webhookSecret, type BotConfig } from "./social/telegram.js";
import { buildPkpass, passImages, passJson, pushUpdates, wwdrPem, type AppleSigner } from "./wallet/apple.js";
import { handleAppleRequest } from "./wallet/appleWebService.js";
import { walletConfig } from "./wallet/config.js";
import { stripImages } from "./wallet/strip.js";
import { FirestoreWalletStore } from "./wallet/firestoreWalletStore.js";
import { GoogleWalletApi, loyaltyClass, loyaltyObject, parseServiceAccount, saveUrl } from "./wallet/google.js";
import { createWalletLink as createWalletLinkImpl, runWalletSync, safeRefreshCard, type WalletDeps } from "./wallet/service.js";

initializeApp();
setGlobalOptions({ region: "europe-central2", maxInstances: 5 });

const POSTER_TOKEN = defineSecret("POSTER_TOKEN");
/** PIN of the barista page /staff (set with `firebase functions:secrets:set STAFF_PIN`). */
const STAFF_PIN = defineSecret("STAFF_PIN");
/** PIN of the «Donuts Post» iOS app (scheduled Instagram/Threads posts) — not the baristas' PIN. */
const SOCIAL_PIN = defineSecret("SOCIAL_PIN");
/** APNs auth key (.p8, PEM) for Donuts Post pushes; key id and team in .env (APNS_KEY_ID, APNS_TEAM_ID). */
const APNS_KEY = defineSecret("APNS_KEY");
const TG_APPROVAL_TOKEN = defineSecret("TG_APPROVAL_TOKEN");
/** Apple Pass Type ID certificate and its key, PEM (docs/wallet-setup.md). */
const APPLE_PASS_CERT = defineSecret("APPLE_PASS_CERT");
const APPLE_PASS_KEY = defineSecret("APPLE_PASS_KEY");
/** Google Wallet service account JSON key. */
const GOOGLE_WALLET_KEY = defineSecret("GOOGLE_WALLET_KEY");
/** Secret of the Poster developer app that sends webhooks (README → «Вебхуки Poster»). */
const POSTER_APP_SECRET = defineSecret("POSTER_APP_SECRET");
const WALLET_SECRETS = [APPLE_PASS_CERT, APPLE_PASS_KEY, GOOGLE_WALLET_KEY];
const isEmulator = process.env.FUNCTIONS_EMULATOR === "true";

/** Only our Hosting site (incl. preview channels) and local dev may call the functions. */
const ALLOWED_ORIGINS: (string | RegExp)[] = [
  "https://donutsclub.kr.ua",
  "https://www.donutsclub.kr.ua",
  "https://donuts-club-krop.web.app",
  "https://donuts-club-krop.firebaseapp.com",
  /^https:\/\/donuts-club-krop--[a-z0-9-]+\.web\.app$/,
  /^http:\/\/localhost:\d+$/,
  /^http:\/\/127\.0\.0\.1:\d+$/,
];

const callableOpts = {
  enforceAppCheck: !isEmulator,
  secrets: [POSTER_TOKEN],
  cors: ALLOWED_ORIGINS,
  memory: "256MiB" as const,
  timeoutSeconds: 30,
};

function deps(): Deps {
  const log = (level: "info" | "warn" | "error", message: string, data: Record<string, unknown>) => logger[level](message, data);
  return {
    poster: new PosterClient({ token: POSTER_TOKEN.value(), log }),
    store: new FirestoreStore(getFirestore()),
    now: () => new Date(),
    log,
  };
}

// Kept per instance: images are read once, the Google OAuth token and class check are reused.
let walletShared: { images: Record<string, Uint8Array>; google: GoogleWalletApi; googleKeyJson: string } | null = null;

function walletDeps(): WalletDeps {
  const base = deps();
  const cfg = walletConfig();
  const signer: AppleSigner = { certPem: APPLE_PASS_CERT.value(), keyPem: APPLE_PASS_KEY.value(), wwdrPem: wwdrPem() };
  const googleKeyJson = GOOGLE_WALLET_KEY.value();
  const key = parseServiceAccount(googleKeyJson);
  if (walletShared?.googleKeyJson !== googleKeyJson) walletShared = { images: passImages(), google: new GoogleWalletApi(key), googleKeyJson };
  const { images, google } = walletShared;
  const origins = ALLOWED_ORIGINS.filter((o): o is string => typeof o === "string");
  const d: WalletDeps = {
    ...base,
    wallet: new FirestoreWalletStore(getFirestore()),
    cfg,
    apple: {
      pkpass: (p) => buildPkpass(passJson(cfg, p.serial, p.authToken, p.data), { ...images, ...stripImages(p.data) }, signer),
      push: (tokens) => pushUpdates(tokens, cfg, signer),
    },
    google: {
      saveUrl: async (p) => {
        await google.ensureClass(loyaltyClass(cfg));
        const obj = loyaltyObject(cfg, p.serial, p.data);
        await google.updateObject(obj); // a re-added card shows today's balance, not the one it was saved with
        return saveUrl(key, obj, origins);
      },
      update: (p) => google.updateObject(loyaltyObject(cfg, p.serial, p.data)),
    },
  };
  d.onClientLoaded = (c) => safeRefreshCard(c, d);
  return d;
}

const walletReady = () => {
  const c = walletConfig();
  return Boolean(c.apple.passTypeId && c.apple.teamId && c.google.issuerId);
};

function feedbackDeps(): FeedbackDeps {
  return {
    store: new FirestoreStore(getFirestore()),
    now: () => new Date(),
    log: (level, message, data) => logger[level](message, data),
  };
}

/** Client IP behind Google's front end (first hop of X-Forwarded-For), hashed before use. */
function clientIp(req: CallableRequest): string {
  const fwd = req.rawRequest.headers["x-forwarded-for"];
  const first = (Array.isArray(fwd) ? fwd[0] : fwd)?.split(",")[0]?.trim();
  return ipKey(first || req.rawRequest.ip);
}

/** The phone comes only from the verified ID token, never from request data. */
function caller(req: CallableRequest): { uid: string; digits: string } {
  if (!req.auth) throw new HttpsError("unauthenticated", "Потрібно увійти.");
  const phone = req.auth.token.phone_number;
  if (!phone) throw new HttpsError("failed-precondition", "Увійдіть за номером телефону.");
  const digits = normalizePhone(phone);
  if (!digits) throw new HttpsError("failed-precondition", MSG.unsupportedPhone);
  return { uid: req.auth.uid, digits };
}

async function run<T>(name: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof HttpsError) throw err;
    if (err instanceof UserError) throw new HttpsError(err.code, err.message);
    if (err instanceof PosterError) {
      logger.error(`${name}: poster failure`, { method: err.method, code: err.code });
      throw new HttpsError("unavailable", MSG.posterDown);
    }
    logger.error(`${name}: unexpected`, { error: err instanceof Error ? err.name : "unknown" });
    throw new HttpsError("internal", MSG.posterDown);
  }
}

/** Wallet secrets ride along so a cabinet visit also refreshes the client's wallet card. */
export const getMyLoyalty = onCall({ ...callableOpts, secrets: [POSTER_TOKEN, ...WALLET_SECRETS] }, (req) =>
  run("getMyLoyalty", () => {
    const { uid, digits } = caller(req);
    return getMyLoyaltyImpl(uid, digits, walletReady() ? walletDeps() : deps());
  }),
);

/** Cabinet buttons «Додати в Apple Wallet / Google Wallet»: returns the link to open. */
export const createWalletLink = onCall({ ...callableOpts, secrets: [POSTER_TOKEN, ...WALLET_SECRETS] }, (req) =>
  run("createWalletLink", () => {
    const { uid, digits } = caller(req);
    if (!walletReady()) throw new UserError("failed-precondition", MSG.walletOff);
    return createWalletLinkImpl(uid, digits, req.data, walletDeps());
  }),
);

/**
 * The pass's webServiceURL: Apple devices register here, fetch updated passes and report errors;
 * the cabinet's download link lives here too. Authenticated per pass (Authorization: ApplePass <token>).
 */
export const appleWallet = onRequest({ secrets: [POSTER_TOKEN, ...WALLET_SECRETS], memory: "256MiB", timeoutSeconds: 30 }, async (req, res) => {
  try {
    const out = await handleAppleRequest(
      {
        method: req.method,
        path: req.path,
        query: Object.fromEntries(Object.entries(req.query).map(([k, v]) => [k, typeof v === "string" ? v : undefined])),
        headers: { authorization: req.get("authorization"), "if-modified-since": req.get("if-modified-since") },
        body: req.body,
      },
      walletDeps(),
    );
    res.status(out.status).set(out.headers ?? {});
    if (out.body === undefined) res.end();
    else if (out.body instanceof Uint8Array) res.send(Buffer.from(out.body));
    else res.send(out.body);
  } catch (err) {
    logger.error("appleWallet: unexpected", { path: req.path.replace(/[0-9a-f]{16,}/g, "…"), error: err instanceof Error ? err.name : "unknown" });
    res.status(500).end();
  }
});

/**
 * Every 5 minutes while the café is open: refreshes wallet cards of clients whose checks just closed
 * (Apple gets a push, Google an object update). At 10:00 it refreshes every card instead — that
 * catches bonuses Poster credits without a check (its birthday bonus).
 */
export const walletSync = onSchedule(
  { schedule: "*/5 7-22 * * *", timeZone: "Europe/Kyiv", secrets: [POSTER_TOKEN, ...WALLET_SECRETS], memory: "256MiB", timeoutSeconds: 240, retryCount: 0 },
  async (event) => {
    if (!walletReady()) return;
    const at = new Date(event.scheduleTime);
    const kyiv = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Kyiv", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
    await runWalletSync(walletDeps(), kyiv === "10:00");
  },
);

export const registerMe = onCall(callableOpts, (req) =>
  run("registerMe", () => {
    const { uid, digits } = caller(req);
    return registerMeImpl(uid, digits, req.data, deps());
  }),
);

/** «Глазур» (/game): what a round can earn today, and a ticket to claim it with. */
export const gameStart = onCall(callableOpts, (req) =>
  run("gameStart", () => {
    const { uid, digits } = caller(req);
    return gameStartImpl(uid, digits, req.data, deps());
  }),
);

/** «Глазур»: the round reached the bonus level — credits config/bonusRules.game within its day/month limits. */
export const gameClaim = onCall(callableOpts, (req) =>
  run("gameClaim", () => {
    const { uid, digits } = caller(req);
    return gameClaimImpl(uid, digits, req.data, deps());
  }),
);

/** Guest review from /feedback — no sign-in; App Check + per-IP limit keep bots out. */
export const submitFeedback = onCall({ ...callableOpts, secrets: [] }, (req) =>
  run("submitFeedback", () => submitFeedbackImpl(req.data, clientIp(req), feedbackDeps())),
);

/**
 * The site's «Що кажуть гості»: reviews with a comment, name but no phone. Served as /api/reviews
 * through a Hosting rewrite, so the CDN caches it (up to 15 min) and the page needs no Firebase SDK.
 */
export const publicReviews = onRequest({ cors: ALLOWED_ORIGINS, memory: "256MiB", timeoutSeconds: 15 }, async (req, res) => {
  if (req.method !== "GET") {
    res.status(405).end();
    return;
  }
  try {
    const out = await publicReviewsImpl(feedbackDeps());
    res.set("Cache-Control", "public, max-age=300, s-maxage=900").json(out);
  } catch (err) {
    logger.error("publicReviews: unexpected", { error: err instanceof Error ? err.name : "unknown" });
    res.status(500).end();
  }
});

/** Barista page /staff: read reviews and choose which show on the site. PIN-protected. */
export const staffAction = onCall({ ...callableOpts, secrets: [STAFF_PIN] }, (req) =>
  run("staffAction", () => staffActionImpl(req.data, clientIp(req), STAFF_PIN.value(), feedbackDeps())),
);

export const remoteAction = onCall({ ...callableOpts, secrets: [] }, (req) => run("remoteAction", () => remoteActionImpl(req.data, clientIp(req), feedbackDeps())));

/**
 * Daily at 09:00 Kyiv: birthday rule from config/bonusRules (disabled by default).
 * Other accruals: the welcome rule inside callables and the game bonus (gameClaim, capped per day/month).
 */
export const birthdayBonuses = onSchedule(
  { schedule: "0 9 * * *", timeZone: "Europe/Kyiv", secrets: [POSTER_TOKEN], memory: "256MiB", timeoutSeconds: 300, retryCount: 0 },
  async () => {
    await runBirthdayBonuses(deps());
  },
);

/**
 * Every 10 minutes while the café is open: clients of the 1% group whose purchases reached 2000 ₴
 * move to «Бонус 3%» (Poster's own transition rule doesn't fire — see bonus/levels.ts).
 */
export const bonusLevels = onSchedule(
  { schedule: "*/10 7-22 * * *", timeZone: "Europe/Kyiv", secrets: [POSTER_TOKEN], memory: "256MiB", timeoutSeconds: 120, retryCount: 0 },
  async () => {
    await runLevelUps(deps());
  },
);

function botConfig(token: string): BotConfig | null {
  const ownerChat = process.env.TG_OWNER_CHAT;
  if (!token || !ownerChat) return null;
  return { token, ownerChat, webhookUrl: `https://europe-central2-${process.env.GCLOUD_PROJECT}.cloudfunctions.net/approvalBot` };
}

function socialDeps(apnsKey = "", tgToken = ""): SocialDeps {
  const bucket = process.env.SOCIAL_BUCKET || `${process.env.GCLOUD_PROJECT}-social`;
  const social = new FirestoreSocialStore(getFirestore());
  const apns =
    apnsKey && process.env.APNS_KEY_ID && process.env.APNS_TEAM_ID
      ? new ApnsSender({ keyPem: apnsKey, keyId: process.env.APNS_KEY_ID, teamId: process.env.APNS_TEAM_ID, topic: "ua.kr.donutsclub.post" }, social, (level, message, data) => logger[level](message, data))
      : undefined;
  const base: SocialDeps = {
    social,
    ...(apns ? { push: (m: PushMessage) => apns.send(m) } : {}),
    media: new BucketMediaStore(getStorage().bucket(bucket)),
    publishApi: (p, a) => (p === "instagram" ? instagramApi(a.userId, a.token, fetch, a.host) : threadsApi(a.userId, a.token, fetch)),
    accountApi: (p) => accountApi(p, fetch),
    now: () => new Date(),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    log: (level, message, data) => logger[level](message, data),
  };
  const cfg = botConfig(tgToken);
  return cfg ? { ...base, approval: new TelegramApproval(cfg, base, fetch) } : base;
}

/**
 * «Donuts Post» iOS app (docs/social-setup.md): one PIN-protected callable. Native app — no App Check
 * and no browser origins; the PIN with its per-IP lockout is the gate.
 */
export const socialAction = onCall({ secrets: [SOCIAL_PIN, TG_APPROVAL_TOKEN, POSTER_TOKEN], cors: false, memory: "256MiB", timeoutSeconds: 120 }, (req) =>
  run("socialAction", () =>
    socialActionImpl(req.data, clientIp(req), SOCIAL_PIN.value(), {
      ...socialDeps("", TG_APPROVAL_TOKEN.value()),
      store: new FirestoreStore(getFirestore()),
      sales: () => salesSummary(new PosterClient({ token: POSTER_TOKEN.value(), timeoutMs: 25_000, log: (level, message, data) => logger[level](message, data) }), new Date()),
    }),
  ),
);

/** Every minute: publishes due posts to Instagram and Threads; hourly also extends the Meta tokens. */
export const socialPublisher = onSchedule(
  { schedule: "* * * * *", timeZone: "Europe/Kyiv", memory: "256MiB", timeoutSeconds: 300, retryCount: 0, maxInstances: 1, secrets: [APNS_KEY, TG_APPROVAL_TOKEN] },
  async (event) => {
    const at = new Date(event.scheduleTime);
    await runSocialTick(socialDeps(APNS_KEY.value(), TG_APPROVAL_TOKEN.value()), new Date(Date.now() + 240_000), at.getUTCMinutes() === 7);
  },
);

export const approvalBot = onRequest({ secrets: [TG_APPROVAL_TOKEN], memory: "256MiB", timeoutSeconds: 30, maxInstances: 2 }, async (req, res) => {
  const token = TG_APPROVAL_TOKEN.value();
  const cfg = botConfig(token);
  if (!cfg || req.method !== "POST" || req.get("x-telegram-bot-api-secret-token") !== webhookSecret(token)) {
    res.status(403).end();
    return;
  }
  const deps = socialDeps("", token);
  try {
    await handleApprovalUpdate(req.body, deps.approval as TelegramApproval, cfg, deps);
  } catch (e) {
    logger.error("approvalBot failed", { error: String(e) });
  }
  res.status(200).end();
});

// ---------- QR menu ----------

const logFn = (level: "info" | "warn" | "error", message: string, data: Record<string, unknown>) => logger[level](message, data);
/** monobank acquiring token; declared only once PAYMENTS_ENABLED=true (README → «Оплата онлайн»). */
const MONOBANK_TOKEN = qrConfig().paymentsEnabled ? defineSecret("MONOBANK_TOKEN") : null;
const QR_SECRETS = MONOBANK_TOKEN ? [POSTER_TOKEN, POSTER_APP_SECRET, MONOBANK_TOKEN] : [POSTER_TOKEN, POSTER_APP_SECRET];

function qrDeps(): QrDeps {
  const db = getFirestore();
  const config = qrConfig();
  return {
    store: new FirestoreQrStore(db),
    events: new FirestoreEventStore(db),
    poster: new PosterClient({ token: POSTER_TOKEN.value(), timeoutMs: 12_000, log: logFn }),
    photos: new BucketPhotoStore(getStorage().bucket(config.photoBucket)),
    config,
    posterAppSecret: POSTER_APP_SECRET.value(),
    verifyAppCheck: isEmulator
      ? undefined
      : async (token) => {
          try {
            await getAppCheck().verifyToken(token);
            return true;
          } catch {
            return false;
          }
        },
    ...(MONOBANK_TOKEN ? { payments: new MonobankProvider(MONOBANK_TOKEN.value()) } : {}),
    now: () => new Date(),
    log: logFn,
    randomId: (bytes) => randomBytes(bytes).toString("base64url"),
  };
}

const header = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** The QR menu's HTTP API behind Hosting rewrites: /api/menu, /api/orders, /api/admin, /api/photos, webhooks. */
export const qrApi = onRequest({ secrets: QR_SECRETS, memory: "256MiB", timeoutSeconds: 30, maxInstances: 5 }, async (req, res) => {
  try {
    const fwd = header(req.headers["x-forwarded-for"])?.split(",")[0]?.trim();
    const out = await handleApi(
      {
        method: req.method,
        path: req.path,
        query: Object.fromEntries(Object.entries(req.query).map(([k, v]) => [k, typeof v === "string" ? v : undefined])),
        headers: Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k, header(v)])),
        body: req.body,
        rawBody: req.rawBody,
        ipKey: ipKey(fwd || req.ip),
        secure: !isEmulator,
      },
      qrDeps(),
    );
    res.status(out.status).set(out.headers ?? {});
    if (out.bytes) res.send(Buffer.from(out.bytes));
    else if (out.body === undefined) res.end();
    else res.json(out.body);
  } catch (err) {
    logger.error("qrApi: unexpected", { path: req.path, error: err instanceof Error ? err.name : "unknown" });
    res.status(500).json({ error: "internal" });
  }
});

/** A journaled Poster webhook: menu objects resync the menu cache; incoming_order/transaction move orders along. */
export const posterEvent = onDocumentCreated(
  { document: "posterEvents/{key}", secrets: QR_SECRETS, memory: "256MiB", timeoutSeconds: 60, retry: false },
  async (event) => {
    const d = event.data?.data();
    if (!d) return;
    const hook: PosterWebhook = { account: d.account, object: d.object, objectId: d.objectId, action: d.action, time: d.time, ...(d.data !== undefined ? { data: d.data } : {}) };
    const deps = qrDeps();
    await processPosterEvent(event.params.key, hook, {
      events: deps.events,
      syncMenu: () => syncMenuWhenFree({ poster: deps.poster, menu: deps.store, now: deps.now, photoHost: deps.config.photoHost, log: logFn }),
      onOrderEvent: (h) => handleOrderEvent(h, deps),
      now: deps.now,
      log: logFn,
    });
  },
);

/**
 * Every minute: order retries and (polling mode) status checks. Every 5 minutes while the café is open
 * it also resyncs the menu — in webhook mode only as a 6-hour safety net. One job keeps Cloud Scheduler cheap.
 */
export const qrTick = onSchedule(
  { schedule: "* * * * *", timeZone: "Europe/Kyiv", secrets: QR_SECRETS, memory: "256MiB", timeoutSeconds: 120, retryCount: 0, maxInstances: 1 },
  async (event) => {
    const deps = qrDeps();
    await watchOrders(deps);
    const at = new Date(event.scheduleTime);
    const { minutes } = kyivClock(at);
    if (minutes % 5 !== 0 || minutes < 7 * 60 || minutes >= 22 * 60) return;
    const index = await deps.store.getSyncIndex();
    if (!shouldScheduledSync(deps.config.syncMode, index.lastSyncAt, deps.now())) return;
    await syncMenu({ poster: deps.poster, menu: deps.store, now: deps.now, photoHost: deps.config.photoHost, log: logFn });
  },
);
