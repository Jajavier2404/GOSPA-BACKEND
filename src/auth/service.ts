import {
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE_SECONDS,
  createSessionToken,
  readSessionId,
} from "../security.ts";

export const SESSION_COOKIE_PATH = "/api/admin";

/**
 * Keeps the active administrator sessions. The session id lives in a signed
 * cookie; this store owns the server-side expiry and revocation.
 */
export class AdminSessionStore {
  private readonly sessions = new Map<string, number>();
  private readonly secret: string;

  constructor(secret: string) {
    this.secret = secret;
  }

  issue(): string {
    const token = createSessionToken(this.secret);
    const sessionId = readSessionId(token, this.secret);
    if (!sessionId) throw new Error("A secure session could not be created.");
    this.sessions.set(sessionId, Date.now() + SESSION_MAX_AGE_SECONDS * 1000);
    this.prune();
    return token;
  }

  isActive(token: string | undefined): boolean {
    if (!token) return false;
    const sessionId = readSessionId(token, this.secret);
    if (!sessionId) return false;
    const expiresAt = this.sessions.get(sessionId);
    if (expiresAt === undefined || expiresAt < Date.now()) {
      this.sessions.delete(sessionId);
      return false;
    }
    return true;
  }

  revoke(token: string | undefined): void {
    if (!token) return;
    const sessionId = readSessionId(token, this.secret);
    if (sessionId) this.sessions.delete(sessionId);
  }

  private prune(): void {
    const now = Date.now();
    for (const [sessionId, expiresAt] of this.sessions) {
      if (expiresAt < now) this.sessions.delete(sessionId);
    }
  }
}

export function serializeSessionCookie(value: string, secure: boolean, maxAge = SESSION_MAX_AGE_SECONDS): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=${value}`,
    `Path=${SESSION_COOKIE_PATH}`,
    `Max-Age=${maxAge}`,
    "HttpOnly",
    "SameSite=Strict",
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

export function readSessionCookie(header: string | undefined): string | undefined {
  if (!header) return undefined;
  return header
    .split(";")
    .map((cookie) => cookie.trim())
    .find((cookie) => cookie.startsWith(`${SESSION_COOKIE_NAME}=`))
    ?.slice(SESSION_COOKIE_NAME.length + 1);
}

interface Attempt {
  count: number;
  firstAttemptAt: number;
}

const MAX_TRACKED_CLIENTS = 10_000;

/**
 * Rate limits administrator sign-in attempts per client. It is intentionally
 * in memory: a deployment with more than one API instance needs a shared
 * store, which is called out in the README.
 */
export class LoginThrottle {
  private readonly attempts = new Map<string, Attempt>();
  private readonly windowMs: number;
  private readonly maxAttempts: number;

  constructor(windowMs = 15 * 60 * 1000, maxAttempts = 5) {
    this.windowMs = windowMs;
    this.maxAttempts = maxAttempts;
  }

  /** Returns the seconds to wait when the client is blocked, otherwise undefined. */
  retryAfterSeconds(clientKey: string, now = Date.now()): number | undefined {
    const current = this.attempts.get(clientKey);
    if (!current) return undefined;
    if (now - current.firstAttemptAt >= this.windowMs) return undefined;
    if (current.count < this.maxAttempts) return undefined;
    return Math.ceil((this.windowMs - (now - current.firstAttemptAt)) / 1000);
  }

  recordFailure(clientKey: string, now = Date.now()): void {
    const current = this.attempts.get(clientKey);
    const attempt = current && now - current.firstAttemptAt < this.windowMs
      ? current
      : { count: 0, firstAttemptAt: now };
    attempt.count += 1;
    this.attempts.set(clientKey, attempt);
    this.prune(now);
  }

  reset(clientKey: string): void {
    this.attempts.delete(clientKey);
  }

  private prune(now: number): void {
    for (const [clientKey, attempt] of this.attempts) {
      if (now - attempt.firstAttemptAt >= this.windowMs) this.attempts.delete(clientKey);
    }
    while (this.attempts.size > MAX_TRACKED_CLIENTS) {
      const oldest = this.attempts.keys().next().value;
      if (!oldest) break;
      this.attempts.delete(oldest);
    }
  }
}
