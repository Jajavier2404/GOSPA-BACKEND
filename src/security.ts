import {
  createHash,
  createHmac,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";

const HASH_BYTES = 64;

export const SESSION_COOKIE_NAME = "lgm_admin";
export const SESSION_MAX_AGE_SECONDS = 8 * 60 * 60;

// --- Passwords -------------------------------------------------------------

export function createPasswordHash(password: string): string {
  const length = Buffer.byteLength(password, "utf8");
  if (length < 12 || length > 1024) {
    throw new Error("The administrator password must be between 12 and 1024 bytes.");
  }
  const salt = randomBytes(16);
  const derived = scryptSync(password, salt, HASH_BYTES);
  return `scrypt$${salt.toString("base64url")}$${derived.toString("base64url")}`;
}

export function verifyPassword(password: string, encodedHash: string): boolean {
  if (Buffer.byteLength(password, "utf8") > 1024) return false;
  const [algorithm, saltValue, hashValue, extra] = encodedHash.split("$");
  if (algorithm !== "scrypt" || !saltValue || !hashValue || extra !== undefined) return false;
  try {
    const salt = Buffer.from(saltValue, "base64url");
    const expected = Buffer.from(hashValue, "base64url");
    if (salt.length < 16 || expected.length !== HASH_BYTES) return false;
    const actual = scryptSync(password, salt, expected.length);
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function safeEqual(left: string, right: string): boolean {
  const leftDigest = createHash("sha256").update(left).digest();
  const rightDigest = createHash("sha256").update(right).digest();
  return timingSafeEqual(leftDigest, rightDigest);
}

// --- Session tokens --------------------------------------------------------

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

function signSession(secret: string, timestamp: string, sessionId: string): string {
  return createHmac("sha256", secret)
    .update(`la-gospa-mater:${timestamp}:${sessionId}`)
    .digest("hex");
}
