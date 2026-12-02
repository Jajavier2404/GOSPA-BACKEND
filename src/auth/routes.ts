import { Router, type Request } from "express";
import type { AppConfig } from "../config.ts";
import { requireAdmin, requireTrustedOrigin } from "../middleware.ts";
import { safeEqual } from "../security.ts";
import type { PasswordVerifier } from "./password.ts";
import { readSessionCookie, serializeSessionCookie, type AdminSessions, type LoginThrottle } from "./service.ts";

/**
 * The sign-in endpoints: opening a session, checking it, and closing it.
 */
export function createAuthRoutes(options: {
  config: AppConfig;
  sessions: AdminSessions;
  throttle: LoginThrottle;
  passwordVerifier: PasswordVerifier;
}): Router {
  const { config, sessions, throttle, passwordVerifier } = options;
  const router = Router();
  const trustedOrigin = requireTrustedOrigin(config.allowedOrigins);
  const adminOnly = requireAdmin(sessions);

  router.post("/api/admin/login", trustedOrigin, async (request, response) => {
    const clientKey = readClientKey(request, config);
    const retryAfter = await throttle.retryAfterSeconds(clientKey);
    if (retryAfter !== undefined) {
      response.setHeader("Retry-After", retryAfter);
      response.status(429).json({ error: "Too many sign-in attempts. Try again later." });
      return;
    }

    const attempt = request.body ?? {};
    const username = attempt.username;
    const password = attempt.password;
    const usernameMatches = typeof username === "string" && safeEqual(username, config.adminUsername);
    const passwordMatches = typeof password === "string" && await passwordVerifier.verify(password, config.adminPasswordHash);
    if (!usernameMatches || !passwordMatches) {
      await throttle.recordFailure(clientKey);
      response.status(401).json({ error: "Invalid username or password." });
      return;
    }

    await throttle.reset(clientKey);
    let token: string;
    try {
      token = await sessions.issue();
    } catch {
      response.status(500).json({ error: "A secure session could not be created." });
      return;
    }
    response.setHeader("Set-Cookie", serializeSessionCookie(token, config));
    // The token also travels in the body: a browser that blocks the cookies
    // between two domains carries the session with it.
    response.json({ authenticated: true, token });
  });

  router.get("/api/admin/session", adminOnly, (_request, response) => {
    response.json({ authenticated: true, username: config.adminUsername });
  });

  router.post("/api/admin/logout", trustedOrigin, adminOnly, async (request, response) => {
    await sessions.revoke(readSessionCookie(request.headers.cookie));
    response.setHeader("Set-Cookie", serializeSessionCookie("", config, 0));
    response.status(204).end();
  });

  return router;
}

/**
 * The key the rate limiter counts the attempts with. Behind the edge the
 * socket address is the address of the platform, so the deployment names the
 * header that carries the real client address.
 */
function readClientKey(request: Request, config: AppConfig): string {
  const header = config.clientAddressHeader ? request.get(config.clientAddressHeader) : undefined;
  return header?.trim() || request.ip || "unknown";
}
