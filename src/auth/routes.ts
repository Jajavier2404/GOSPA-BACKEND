import { Router } from "express";
import type { AppConfig } from "../config.ts";
import { requireAdmin, requireTrustedOrigin } from "../middleware.ts";
import { safeEqual, verifyPassword } from "../security.ts";
import { serializeSessionCookie, type AdminSessionStore, type LoginThrottle } from "./service.ts";

/**
 * The sign-in endpoints: opening a session, checking it, and closing it.
 */
export function createAuthRoutes(options: {
  config: AppConfig;
  sessions: AdminSessionStore;
  throttle: LoginThrottle;
}): Router {
  const { config, sessions, throttle } = options;
  const router = Router();
  const trustedOrigin = requireTrustedOrigin(config.allowedOrigins);
  const adminOnly = requireAdmin(sessions);

  router.post("/api/admin/login", trustedOrigin, (request, response) => {
    const clientKey = request.ip ?? "unknown";
    const retryAfter = throttle.retryAfterSeconds(clientKey);
    if (retryAfter !== undefined) {
      response.setHeader("Retry-After", retryAfter);
      response.status(429).json({ error: "Too many sign-in attempts. Try again later." });
      return;
    }

    const attempt = request.body ?? {};
    const username = attempt.username;
    const password = attempt.password;
    const usernameMatches = typeof username === "string" && safeEqual(username, config.adminUsername);
    const passwordMatches = typeof password === "string" && verifyPassword(password, config.adminPasswordHash);
    if (!usernameMatches || !passwordMatches) {
      throttle.recordFailure(clientKey);
      response.status(401).json({ error: "Invalid username or password." });
      return;
    }

    throttle.reset(clientKey);
    let token: string;
    try {
      token = sessions.issue();
    } catch {
      response.status(500).json({ error: "A secure session could not be created." });
      return;
    }
    response.setHeader("Set-Cookie", serializeSessionCookie(token, config.secureCookies));
    response.json({ authenticated: true });
  });

  router.get("/api/admin/session", adminOnly, (_request, response) => {
    response.json({ authenticated: true, username: config.adminUsername });
  });

  router.post("/api/admin/logout", trustedOrigin, adminOnly, (request, response) => {
    sessions.revoke(readCookie(request.headers.cookie));
    response.setHeader("Set-Cookie", serializeSessionCookie("", config.secureCookies, 0));
    response.status(204).end();
  });

  return router;
}

function readCookie(header: string | undefined): string | undefined {
  if (!header) return undefined;
  return header
    .split(";")
    .map((cookie) => cookie.trim())
    .find((cookie) => cookie.startsWith("lgm_admin="))
    ?.slice("lgm_admin=".length);
}
