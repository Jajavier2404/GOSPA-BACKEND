import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { readConfig } from "../src/config.ts";
import { createPasswordHash, verifyPassword } from "../src/security.ts";

const baseEnvironment = {
  ADMIN_PASSWORD_HASH: "scrypt$sample$hash",
  ADMIN_SESSION_SECRET: "a-session-secret-with-more-than-32-characters",
};

test("Cloudflare allows the Vercel storefront and the custom www domain", () => {
  const workerConfig = JSON.parse(readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8")) as {
    vars: { WEB_ORIGIN: string };
  };
  assert.deepEqual(
    workerConfig.vars.WEB_ORIGIN.split(",").map((origin) => origin.trim()),
    ["https://gospa-frontend-mu.vercel.app", "https://www.gospa-mater.store"],
  );
});

test("runtime config requires an scrypt password hash and strong session secret", () => {
  assert.throws(() => readConfig({ ...baseEnvironment, ADMIN_PASSWORD_HASH: "" }), /ADMIN_PASSWORD_HASH/);
  assert.throws(() => readConfig({ ...baseEnvironment, ADMIN_SESSION_SECRET: "too-short" }), /ADMIN_SESSION_SECRET/);
});

test("Backblaze image storage config is optional but must be complete", () => {
  assert.equal(readConfig(baseEnvironment).imageStorage, undefined);
  assert.throws(() => readConfig({
    ...baseEnvironment,
    B2_KEY_ID: "00508fbb39d8c3c0000000001",
  }), /B2_KEY_ID.*B2_APPLICATION_KEY.*B2_BUCKET_ID.*B2_BUCKET_NAME/);
  assert.deepEqual(readConfig({
    ...baseEnvironment,
    B2_KEY_ID: "00508fbb39d8c3c0000000001",
    B2_APPLICATION_KEY: "an-application-key",
    B2_BUCKET_ID: "20086f2b9bf3393da82c031c",
    B2_BUCKET_NAME: "gospa",
  }).imageStorage, {
    keyId: "00508fbb39d8c3c0000000001",
    applicationKey: "an-application-key",
    bucketId: "20086f2b9bf3393da82c031c",
    bucketName: "gospa",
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
