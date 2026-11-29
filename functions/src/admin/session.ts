import { createHash, randomBytes } from "node:crypto";
import type { AdminRole } from "../menu/model.js";
import type { QrStore } from "../api/store.js";

/** Firebase Hosting forwards only the cookie named `__session` to functions. */
export const COOKIE = "__session";
export const SESSION_MS = 30 * 24 * 3600_000;

export const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex");

export function readCookie(header: string | undefined, name = COOKIE): string | null {
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim()) || null;
  }
  return null;
}

export function sessionCookie(token: string, maxAgeMs: number, secure: boolean): string {
  return [`${COOKIE}=${encodeURIComponent(token)}`, "Path=/", "HttpOnly", "SameSite=Strict", `Max-Age=${Math.floor(maxAgeMs / 1000)}`, ...(secure ? ["Secure"] : [])].join("; ");
}

export async function startSession(store: QrStore, login: string, role: AdminRole, now: Date): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await store.createSession(tokenHash(token), { login, role, expiresAt: new Date(now.getTime() + SESSION_MS) });
  return token;
}

export async function currentAdmin(store: QrStore, cookieHeader: string | undefined, now: Date): Promise<{ login: string; role: AdminRole; token: string } | null> {
  const token = readCookie(cookieHeader);
  if (!token || token.length > 100) return null;
  const s = await store.getSession(tokenHash(token));
  if (!s || s.expiresAt <= now) return null;
  return { login: s.login, role: s.role, token };
}
