import assert from "node:assert/strict";
import { test } from "node:test";
import { readConfig } from "../src/config/runtime-config.ts";
import { createPasswordHash, verifyPassword } from "../src/security/password.ts";

const baseEnvironment = {
  ADMIN_PASSWORD_HASH: "scrypt$sample$hash",
  ADMIN_SESSION_SECRET: "a-session-secret-with-more-than-32-characters",
};

test("runtime config requires an scrypt password hash and strong session secret", () => {
  assert.throws(() => readConfig({ ...baseEnvironment, ADMIN_PASSWORD_HASH: "" }), /ADMIN_PASSWORD_HASH/);
  assert.throws(() => readConfig({ ...baseEnvironment, ADMIN_SESSION_SECRET: "too-short" }), /ADMIN_SESSION_SECRET/);
});

test("Supabase image storage config is optional but must be complete and use HTTPS", () => {
  assert.equal(readConfig(baseEnvironment).imageStorage, undefined);
  assert.throws(() => readConfig({
    ...baseEnvironment,
    SUPABASE_URL: "https://project.supabase.co",
  }), /SUPABASE_URL.*SUPABASE_STORAGE_BUCKET.*SUPABASE_SERVICE_ROLE_KEY/);
  assert.throws(() => readConfig({
    ...baseEnvironment,
    SUPABASE_URL: "http://project.supabase.co",
    SUPABASE_STORAGE_BUCKET: "product-images",
    SUPABASE_SERVICE_ROLE_KEY: "test-only-key",
  }), /HTTPS/);
  assert.deepEqual(readConfig({
    ...baseEnvironment,
    SUPABASE_URL: "https://project.supabase.co",
    SUPABASE_STORAGE_BUCKET: "product-images",
    SUPABASE_SERVICE_ROLE_KEY: "test-only-key",
  }).imageStorage, {
    projectUrl: "https://project.supabase.co",
    bucket: "product-images",
    serviceRoleKey: "test-only-key",
  });
});

test("administrator password hashes are salted, non-reversible, and verifiable", () => {
  const password = "correct-horse-battery-staple";
  const hash = createPasswordHash(password);
  assert.match(hash, /^scrypt\$/);
  assert.equal(hash.includes(password), false);
  assert.equal(verifyPassword(password, hash), true);
  assert.equal(verifyPassword("another-password", hash), false);
  assert.throws(() => createPasswordHash("short"), /12 and 1024 bytes/);
});

test("runtime config requires HTTPS for non-local web origins and secures production cookies", () => {
  assert.throws(() => readConfig({
    ...baseEnvironment,
    WEB_ORIGIN: "http://gospa.example",
  }), /HTTPS/);
  const config = readConfig({
    ...baseEnvironment,
    WEB_ORIGIN: "https://gospa.example",
    NODE_ENV: "production",
  });
  assert.deepEqual(config.allowedOrigins, ["https://gospa.example"]);
  assert.equal(config.secureCookies, true);
});
