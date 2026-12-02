import assert from "node:assert/strict";
import { test } from "node:test";
import { LocalPasswordVerifier } from "../src/auth/password.ts";
import { createPasswordHash } from "../src/security.ts";

test("the password verifier accepts the right password and rejects the wrong one", async () => {
  const verifier = new LocalPasswordVerifier();
  const hash = createPasswordHash("test-only-strong-password");

  assert.equal(await verifier.verify("test-only-strong-password", hash), true);
  assert.equal(await verifier.verify("wrong-password", hash), false);
  assert.equal(await verifier.verify("test-only-strong-password", "not-a-hash"), false);
});

test("the password verifier never throws on a malformed hash", async () => {
  const verifier = new LocalPasswordVerifier();
  assert.equal(await verifier.verify("test-only-strong-password", "scrypt$only-one-part"), false);
  assert.equal(await verifier.verify("test-only-strong-password", ""), false);
});
