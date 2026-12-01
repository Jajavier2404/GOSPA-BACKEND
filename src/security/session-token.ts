import {
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

export const SESSION_COOKIE_NAME = "lgm_admin";
export const SESSION_MAX_AGE_SECONDS = 8 * 60 * 60;

export function createSessionToken(secret: string, issuedAt = Date.now()): string {
  const timestamp = Math.floor(issuedAt / 1000).toString();
  const sessionId = randomBytes(24).toString("base64url");
  return `${timestamp}.${sessionId}.${signSession(secret, timestamp, sessionId)}`;
}

export function readSessionId(token: string, secret: string, now = Date.now()): string | undefined {
  const [timestamp, sessionId, signature, extra] = token.split(".");
  if (!timestamp || !sessionId || !signature || extra !== undefined || !/^\d+$/.test(timestamp)) {
    return undefined;
  }
  const issuedAt = Number(timestamp);
  const nowSeconds = Math.floor(now / 1000);
  if (!Number.isSafeInteger(issuedAt) || issuedAt > nowSeconds + 60) return undefined;
  if (nowSeconds - issuedAt > SESSION_MAX_AGE_SECONDS) return undefined;
  if (!/^[A-Za-z0-9_-]{32}$/.test(sessionId)) return undefined;
  const expected = Buffer.from(signSession(secret, timestamp, sessionId), "hex");
  const received = Buffer.from(signature, "hex");
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) return undefined;
  return sessionId;
}

export function verifySessionToken(token: string, secret: string, now = Date.now()): boolean {
  return readSessionId(token, secret, now) !== undefined;
}

function signSession(secret: string, timestamp: string, sessionId: string): string {
  return createHmac("sha256", secret)
    .update(`la-gospa-mater:${timestamp}:${sessionId}`)
    .digest("hex");
}
