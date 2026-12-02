import { DurableObject } from "cloudflare:workers";
import { verifyPassword } from "../security.ts";

/**
 * The Durable Object that verifies the administrator password.
 *
 * Verifying a scrypt hash costs about 30 ms of CPU, and the Workers Free plan
 * allows 10 ms per request. A Durable Object has its own CPU budget, so the
 * check happens there and the request that carries it stays cheap. The
 * password never leaves Cloudflare.
 */
export class PasswordVerifier extends DurableObject<PasswordVerifierEnv> {
  async fetch(request: Request): Promise<Response> {
    let body: { password?: unknown; hash?: unknown };
    try {
      body = await request.json() as { password?: unknown; hash?: unknown };
    } catch {
      return json({ valid: false }, 400);
    }
    const password = typeof body.password === "string" ? body.password : "";
    const hash = typeof body.hash === "string" ? body.hash : "";
    const valid = password.length > 0 && hash.length > 0 && verifyPassword(password, hash);
    return json({ valid });
  }
}

interface PasswordVerifierEnv {
  PASSWORD_VERIFIER: DurableObjectNamespace;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}
