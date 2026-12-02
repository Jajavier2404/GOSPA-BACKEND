import assert from "node:assert/strict";
import { test } from "node:test";
import { readConfig } from "../src/config.ts";
import { readSessionCookie, serializeSessionCookie } from "../src/auth/service.ts";

const baseEnvironment = {
  ADMIN_PASSWORD_HASH: "scrypt$sample$hash",
  ADMIN_SESSION_SECRET: "a-session-secret-with-more-than-32-characters",
};

test("the session cookie follows the policy of the deployment", () => {
  const sameSite = readConfig(baseEnvironment);
  assert.equal(sameSite.sessionSameSite, "strict");
  const sameSiteCookie = serializeSessionCookie("token", sameSite);
  assert.match(sameSiteCookie, /SameSite=Strict/);
  assert.match(sameSiteCookie, /HttpOnly/);
  assert.doesNotMatch(sameSiteCookie, /Secure/);

  const crossSite = readConfig({ ...baseEnvironment, SESSION_SAME_SITE: "none" });
  assert.equal(crossSite.sessionSameSite, "none");
  const crossSiteCookie = serializeSessionCookie("token", crossSite);
  assert.match(crossSiteCookie, /SameSite=None/);
  assert.match(crossSiteCookie, /Secure/);
});

test("the session cookie policy is validated", () => {
  assert.throws(() => readConfig({ ...baseEnvironment, SESSION_SAME_SITE: "sometimes" }), /SESSION_SAME_SITE/);
});

test("the session cookie is read back from the request header", () => {
  assert.equal(readSessionCookie("lgm_admin=abc; other=1"), "abc");
  assert.equal(readSessionCookie("other=1"), undefined);
  assert.equal(readSessionCookie(undefined), undefined);
});
