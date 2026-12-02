import type { ImageStorageConfig } from "./images/storage.ts";

export type SameSitePolicy = "strict" | "lax" | "none";

export interface AppConfig {
  adminUsername: string;
  adminPasswordHash: string;
  sessionSecret: string;
  allowedOrigins: string[];
  secureCookies: boolean;
  sessionSameSite: SameSitePolicy;
  clientAddressHeader?: string;
  imageStorage?: ImageStorageConfig;
}

export interface RuntimeConfig extends AppConfig {
  port: number;
  databaseUrl?: string;
  databaseUrlUnpooled?: string;
}

const SAME_SITE_POLICIES: SameSitePolicy[] = ["strict", "lax", "none"];

export function readConfig(environment: NodeJS.ProcessEnv = process.env): RuntimeConfig {
  const adminPasswordHash = environment.ADMIN_PASSWORD_HASH?.trim() ?? "";
  const sessionSecret = environment.ADMIN_SESSION_SECRET ?? "";
  const keyId = environment.B2_KEY_ID?.trim() ?? "";
  const applicationKey = environment.B2_APPLICATION_KEY?.trim() ?? "";
  const bucketId = environment.B2_BUCKET_ID?.trim() ?? "";
  const bucketName = environment.B2_BUCKET_NAME?.trim() ?? "";
  if (!adminPasswordHash.startsWith("scrypt$")) {
    throw new Error("ADMIN_PASSWORD_HASH must be generated with `npm run admin:hash` and configured in the environment.");
  }
  if (Buffer.byteLength(sessionSecret, "utf8") < 32) {
    throw new Error("ADMIN_SESSION_SECRET must contain at least 32 bytes.");
  }
  const storageValues = [keyId, applicationKey, bucketId, bucketName];
  const hasStorageSettings = storageValues.some(Boolean);
  const hasCompleteStorageSettings = storageValues.every(Boolean);
  if (hasStorageSettings && !hasCompleteStorageSettings) {
    throw new Error("B2_KEY_ID, B2_APPLICATION_KEY, B2_BUCKET_ID, and B2_BUCKET_NAME must all be configured together.");
  }
  let imageStorage: RuntimeConfig["imageStorage"];
  if (hasCompleteStorageSettings) {
    imageStorage = { keyId, applicationKey, bucketId, bucketName };
  }
  const port = Number(environment.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error("PORT must be an integer between 1 and 65535.");
  }
  const allowedOrigins = readAllowedOrigins(environment.WEB_ORIGIN);
  const sessionSameSite = readSameSitePolicy(environment.SESSION_SAME_SITE);
  const clientAddressHeader = environment.CLIENT_ADDRESS_HEADER?.trim() || undefined;
  const databaseUrl = environment.DATABASE_URL?.trim() || undefined;
  const databaseUrlUnpooled = environment.DATABASE_URL_UNPOOLED?.trim() || undefined;
  return {
    adminUsername: environment.ADMIN_USERNAME?.trim() || "admin",
    adminPasswordHash,
    sessionSecret,
    allowedOrigins,
    secureCookies: environment.NODE_ENV === "production",
    sessionSameSite,
    ...(clientAddressHeader ? { clientAddressHeader } : {}),
    port,
    ...(databaseUrl ? { databaseUrl } : {}),
    ...(databaseUrlUnpooled ? { databaseUrlUnpooled } : {}),
    ...(imageStorage ? { imageStorage } : {}),
  };
}

/**
 * The storefront origins allowed to call the API. More than one origin is
 * accepted, separated by commas, because the storefront can be served from
 * more than one domain. Every origin is matched exactly: a preview deployment
 * of the storefront needs its own entry.
 */
function readAllowedOrigins(webOrigin: string | undefined): string[] {
  const configured = (webOrigin ?? "http://localhost:5173")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
  if (configured.length === 0) {
    throw new Error("WEB_ORIGIN must be an absolute URL.");
  }
  return configured.map((origin) => {
    let parsed: URL;
    try {
      parsed = new URL(origin);
    } catch {
      throw new Error("WEB_ORIGIN must be an absolute URL.");
    }
    if (parsed.protocol !== "https:" && parsed.hostname !== "localhost" && parsed.hostname !== "127.0.0.1") {
      throw new Error("WEB_ORIGIN must use HTTPS outside localhost.");
    }
    return parsed.origin;
  });
}

function readSameSitePolicy(value: string | undefined): SameSitePolicy {
  const policy = (value?.trim() || "strict").toLowerCase();
  if (!SAME_SITE_POLICIES.includes(policy as SameSitePolicy)) {
    throw new Error("SESSION_SAME_SITE must be one of: strict, lax, none.");
  }
  return policy as SameSitePolicy;
}
