import type { ImageStorageConfig } from "../storage/image-storage.ts";

export interface AppConfig {
  adminUsername: string;
  adminPasswordHash: string;
  sessionSecret: string;
  allowedOrigins: string[];
  secureCookies: boolean;
  imageStorage?: ImageStorageConfig;
}

export interface RuntimeConfig extends AppConfig {
  port: number;
  dataFile: string;
  databaseUrl?: string;
  databaseUrlUnpooled?: string;
}

export function readConfig(environment: NodeJS.ProcessEnv = process.env): RuntimeConfig {
  const adminPasswordHash = environment.ADMIN_PASSWORD_HASH?.trim() ?? "";
  const sessionSecret = environment.ADMIN_SESSION_SECRET ?? "";
  const supabaseUrl = environment.SUPABASE_URL?.trim() ?? "";
  const supabaseBucket = environment.SUPABASE_STORAGE_BUCKET?.trim() ?? "";
  const supabaseServiceRoleKey = environment.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "";
  if (!adminPasswordHash.startsWith("scrypt$")) {
    throw new Error("ADMIN_PASSWORD_HASH must be generated with `npm run admin:hash` and configured in the environment.");
  }
  if (Buffer.byteLength(sessionSecret, "utf8") < 32) {
    throw new Error("ADMIN_SESSION_SECRET must contain at least 32 bytes.");
  }
  const storageValues = [supabaseUrl, supabaseBucket, supabaseServiceRoleKey];
  const hasStorageSettings = storageValues.some(Boolean);
  const hasCompleteStorageSettings = storageValues.every(Boolean);
  if (hasStorageSettings && !hasCompleteStorageSettings) {
    throw new Error("SUPABASE_URL, SUPABASE_STORAGE_BUCKET, and SUPABASE_SERVICE_ROLE_KEY must all be configured together.");
  }
  let imageStorage: RuntimeConfig["imageStorage"];
  if (hasCompleteStorageSettings) {
    let storageUrl: URL;
    try {
      storageUrl = new URL(supabaseUrl);
    } catch {
      throw new Error("SUPABASE_URL must be an HTTPS project URL.");
    }
    if (storageUrl.protocol !== "https:" || storageUrl.username || storageUrl.password || storageUrl.pathname !== "/" || storageUrl.search || storageUrl.hash) {
      throw new Error("SUPABASE_URL must be an HTTPS project URL without a path or credentials.");
    }
    imageStorage = {
      projectUrl: storageUrl.origin,
      bucket: supabaseBucket,
      serviceRoleKey: supabaseServiceRoleKey,
    };
  }
  const port = Number(environment.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error("PORT must be an integer between 1 and 65535.");
  }
  const webOrigin = environment.WEB_ORIGIN ?? "http://localhost:5173";
  let origin: URL;
  try {
    origin = new URL(webOrigin);
  } catch {
    throw new Error("WEB_ORIGIN must be an absolute URL.");
  }
  if (origin.protocol !== "https:" && origin.hostname !== "localhost" && origin.hostname !== "127.0.0.1") {
    throw new Error("WEB_ORIGIN must use HTTPS outside localhost.");
  }
  const databaseUrl = environment.DATABASE_URL?.trim() || undefined;
  const databaseUrlUnpooled = environment.DATABASE_URL_UNPOOLED?.trim() || undefined;
  return {
    adminUsername: environment.ADMIN_USERNAME?.trim() || "admin",
    adminPasswordHash,
    sessionSecret,
    allowedOrigins: [origin.origin],
    secureCookies: environment.NODE_ENV === "production",
    port,
    dataFile: environment.DATA_FILE ?? "./data/products.json",
    ...(databaseUrl ? { databaseUrl } : {}),
    ...(databaseUrlUnpooled ? { databaseUrlUnpooled } : {}),
    ...(imageStorage ? { imageStorage } : {}),
  };
}
