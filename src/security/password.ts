import {
  createHash,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";

const HASH_BYTES = 64;

export function createPasswordHash(password: string): string {
  const length = Buffer.byteLength(password, "utf8");
  if (length < 12 || length > 1024) {
    throw new Error("The administrator password must be between 12 and 1024 bytes.");
  }
  const salt = randomBytes(16);
  const derived = scryptSync(password, salt, HASH_BYTES);
  return `scrypt$${salt.toString("base64url")}$${derived.toString("base64url")}`;
}

export function verifyPassword(password: string, encodedHash: string): boolean {
  if (Buffer.byteLength(password, "utf8") > 1024) return false;
  const [algorithm, saltValue, hashValue, extra] = encodedHash.split("$");
  if (algorithm !== "scrypt" || !saltValue || !hashValue || extra !== undefined) return false;
  try {
    const salt = Buffer.from(saltValue, "base64url");
    const expected = Buffer.from(hashValue, "base64url");
    if (salt.length < 16 || expected.length !== HASH_BYTES) return false;
    const actual = scryptSync(password, salt, expected.length);
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function safeEqual(left: string, right: string): boolean {
  const leftDigest = createHash("sha256").update(left).digest();
  const rightDigest = createHash("sha256").update(right).digest();
  return timingSafeEqual(leftDigest, rightDigest);
}
