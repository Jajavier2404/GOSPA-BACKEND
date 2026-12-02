import type { ErrorRequestHandler, Request, RequestHandler } from "express";
import { readSessionCookie, type AdminSessions } from "./auth/service.ts";

export function securityHeaders(): RequestHandler {
  return (_request, response, next) => {
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("X-Frame-Options", "DENY");
    response.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    response.setHeader("Cache-Control", "no-store");
    next();
  };
}

export function crossOriginHeaders(allowedOrigins: string[]): RequestHandler {
  return (request, response, next) => {
    const origin = request.get("origin");
    if (origin && allowedOrigins.includes(origin)) {
      response.setHeader("Access-Control-Allow-Origin", origin);
      response.setHeader("Access-Control-Allow-Credentials", "true");
      response.setHeader("Vary", "Origin");
    }
    if (request.method === "OPTIONS") {
      response.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, OPTIONS");
      response.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
      response.status(204).end();
      return;
    }
    next();
  };
}

export function requireTrustedOrigin(allowedOrigins: string[]): RequestHandler {
  return (request, response, next) => {
    const origin = request.get("origin");
    if (!origin || !allowedOrigins.includes(origin)) {
      response.status(403).json({ error: "Request origin is not allowed." });
      return;
    }
    next();
  };
}

export function requireAdmin(sessions: AdminSessions): RequestHandler {
  return async (request, response, next) => {
    const token = readSessionToken(request);
    if (!(await sessions.isActive(token))) {
      response.status(401).json({ error: "Administrator sign-in is required." });
      return;
    }
    next();
  };
}

/**
 * The session of the request.
 *
 * The cookie is the primary way to carry it, and it stays out of the reach of
 * the page. A browser that refuses to send cookies between two domains can
 * carry the same session in the `Authorization` header instead.
 */
function readSessionToken(request: Request): string | undefined {
  const cookie = readSessionCookie(request.headers.cookie);
  if (cookie) return cookie;
  const header = request.get("authorization");
  if (!header) return undefined;
  const [scheme, value] = header.split(" ");
  if (!value || scheme.toLowerCase() !== "bearer") return undefined;
  return value.trim() || undefined;
}

export function errorHandler(): ErrorRequestHandler {
  return (error, _request, response, _next) => {
    if (isPayloadTooLarge(error)) {
      response.status(413).json({ error: "Images must be 5 MB or smaller." });
      return;
    }
    if (error instanceof SyntaxError && "body" in error) {
      response.status(400).json({ error: "Request body must be valid JSON." });
      return;
    }
    console.error("Request failed:", error instanceof Error ? error.message : "Unknown error");
    response.status(500).json({ error: "The request could not be completed." });
  };
}

function isPayloadTooLarge(error: unknown): boolean {
  return typeof error === "object" && error !== null && "status" in error && (error as { status: number }).status === 413;
}
