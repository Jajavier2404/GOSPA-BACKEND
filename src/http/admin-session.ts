import {
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE_SECONDS,
  createSessionToken,
  readSessionId,
} from "../security/session-token.ts";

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
