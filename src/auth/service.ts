import {
  createSessionToken,
  readSessionId,
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE_SECONDS,
} from "../security.ts";
import type { AppConfig, SameSitePolicy } from "../config.ts";

export const SESSION_COOKIE_PATH = "/api/admin";

/**
 * The administrator sessions, as the HTTP layer needs them.
 *
 * The contract is asynchronous because a deployment with more than one
 * instance (a Cloudflare Worker, for example) keeps the sessions in the
 * shared database instead of in the memory of a single process.
 */
export interface AdminSessions {
  issue(): Promise<string>;
  isActive(token: string | undefined): Promise<boolean>;
  revoke(token: string | undefined): Promise<void>;
}

/**
 * The sign-in rate limiter, as the HTTP layer needs it.
 */
export interface LoginThrottle {
  retryAfterSeconds(clientKey: string): Promise<number | undefined>;
  recordFailure(clientKey: string): Promise<void>;
  reset(clientKey: string): Promise<void>;
}

/**
 * The sessions of a single process. It is the double the tests use and the
 * fallback of a local server that runs one instance.
 */
export class MemoryAdminSessions implements AdminSessions {
  private readonly sessions = new Map<string, number>();
  private readonly secret: string;

  constructor(secret: string) {
    this.secret = secret;
  }

  async issue(): Promise<string> {
    const token = createSessionToken(this.secret);
    const sessionId = readSessionId(token, this.secret);
    if (!sessionId) throw new Error("A secure session could not be created.");
    this.sessions.set(sessionId, Date.now() + SESSION_MAX_AGE_SECONDS * 1000);
    this.prune();
    return token;
  }

  async isActive(token: string | undefined): Promise<boolean> {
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

  async revoke(token: string | undefined): Promise<void> {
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

export interface Attempt {
  count: number;
  firstAttemptAt: number;
}

export const LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_MAX_ATTEMPTS = 5;

/**
 * The rate limiter of a single process.
 */
export class MemoryLoginThrottle implements LoginThrottle {
  private readonly attempts = new Map<string, Attempt>();
  private readonly windowMs: number;
  private readonly maxAttempts: number;

  constructor(windowMs = LOGIN_WINDOW_MS, maxAttempts = LOGIN_MAX_ATTEMPTS) {
    this.windowMs = windowMs;
    this.maxAttempts = maxAttempts;
  }

  /** Returns the seconds to wait when the client is blocked, otherwise undefined. */
  async retryAfterSeconds(clientKey: string, now = Date.now()): Promise<number | undefined> {
    const attempt = this.attempts.get(clientKey);
    if (!attempt) return undefined;
    const elapsed = now - attempt.firstAttemptAt;
    if (elapsed >= this.windowMs) return undefined;
    if (attempt.count < this.maxAttempts) return undefined;
    return Math.ceil((this.windowMs - elapsed) / 1000);
  }

  async recordFailure(clientKey: string, now = Date.now()): Promise<void> {
    const attempt = this.attempts.get(clientKey);
    const current = attempt && now - attempt.firstAttemptAt < this.windowMs
      ? attempt
      : { count: 0, firstAttemptAt: now };
    current.count += 1;
    this.attempts.set(clientKey, current);
    this.prune(now);
  }

  async reset(clientKey: string): Promise<void> {
    this.attempts.delete(clientKey);
  }

  private prune(now: number): void {
    for (const [clientKey, attempt] of this.attempts) {
      if (now - attempt.firstAttemptAt >= this.windowMs) this.attempts.delete(clientKey);
    }
  }
}

/**
 * The session cookie. The policy follows the deployment: a storefront served
 * from another domain needs `none`, because the browser only sends a `strict`
 * cookie to the same site.
 */
export function serializeSessionCookie(value: string, config: AppConfig, maxAge = SESSION_MAX_AGE_SECONDS): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=${value}`,
    `Path=${SESSION_COOKIE_PATH}`,
    `Max-Age=${maxAge}`,
    "HttpOnly",
    `SameSite=${readSameSiteCookieValue(config.sessionSameSite)}`,
  ];
  if (config.secureCookies || config.sessionSameSite === "none") parts.push("Secure");
  return parts.join("; ");
}

/**
 * The value the browser expects: the policy in the canonical spelling.
 */
function readSameSiteCookieValue(policy: SameSitePolicy): string {
  return policy.charAt(0).toUpperCase() + policy.slice(1);
}

export function readSessionCookie(header: string | undefined): string | undefined {
  if (!header) return undefined;
  return header
    .split(";")
    .map((cookie) => cookie.trim())
    .find((cookie) => cookie.startsWith(`${SESSION_COOKIE_NAME}=`))
    ?.slice(`${SESSION_COOKIE_NAME}=`.length);
}
