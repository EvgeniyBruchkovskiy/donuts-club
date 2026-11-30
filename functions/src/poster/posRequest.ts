import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Requests from our app on the Poster POS terminal arrive through Poster's proxy
 * (`Poster.makeRequest`), signed with the app secret:
 * `X-Poster-Signature = md5(url + JSON body + X-Poster-Time + secret)` (GET requests sign no body).
 * Poster also adds `X-Poster-Url` (account), `X-Poster-Spot-Id` and `X-Poster-Tablet-Id`.
 */
export interface PosCaller {
  account: string;
  spotId: number | null;
  tabletId: number | null;
}

export function posSignature(url: string, body: string, time: string, secret: string): string {
  return createHash("md5").update(url + body + time + secret).digest("hex");
}

const MAX_SKEW_S = 600;

/**
 * Checks the signature against every spelling of the body Poster may have signed (none, `{}`,
 * re-serialised JSON, the raw bytes); our app keeps bodies empty and puts the action in the URL,
 * so the URL alone carries what matters.
 */
export function verifyPosRequest(input: {
  url: string;
  headers: Record<string, string | undefined>;
  body: unknown;
  rawBody?: Buffer;
  secret: string;
  now: Date;
  account?: string;
}): PosCaller | null {
  const { headers, secret } = input;
  const sig = (headers["x-poster-signature"] ?? "").toLowerCase();
  const time = headers["x-poster-time"] ?? "";
  if (!secret || !/^[a-f0-9]{32}$/.test(sig) || !/^\d{9,11}$/.test(time)) return null;
  if (Math.abs(input.now.getTime() / 1000 - Number(time)) > MAX_SKEW_S) return null;
  const bodies = new Set(["", "{}", "[]"]);
  if (input.body && typeof input.body === "object" && Object.keys(input.body).length) bodies.add(JSON.stringify(input.body));
  if (input.rawBody?.length) bodies.add(input.rawBody.toString("utf8"));
  const want = Buffer.from(sig, "hex");
  const ok = [...bodies].some((b) => timingSafeEqual(Buffer.from(posSignature(input.url, b, time, secret), "hex"), want));
  if (!ok) return null;
  const account = (headers["x-poster-url"] ?? "").trim().toLowerCase();
  if (input.account && account !== input.account.toLowerCase()) return null;
  const id = (v: string | undefined) => (v && /^\d+$/.test(v) ? Number(v) : null);
  return { account, spotId: id(headers["x-poster-spot-id"]), tabletId: id(headers["x-poster-tablet-id"]) };
}
