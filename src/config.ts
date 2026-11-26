import type { AppConfig } from "./app.ts";

export interface RuntimeConfig extends AppConfig {
  port: number;
  dataFile: string;
}

export function readConfig(environment: NodeJS.ProcessEnv = process.env): RuntimeConfig {
  const adminPasswordHash = environment.ADMIN_PASSWORD_HASH?.trim() ?? "";
  const sessionSecret = environment.ADMIN_SESSION_SECRET ?? "";
  if (!adminPasswordHash.startsWith("scrypt$")) {
    throw new Error("ADMIN_PASSWORD_HASH must be generated with `npm run admin:hash` and configured in the environment.");
  }
  if (Buffer.byteLength(sessionSecret, "utf8") < 32) {
    throw new Error("ADMIN_SESSION_SECRET must contain at least 32 bytes.");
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
  return {
    adminUsername: environment.ADMIN_USERNAME?.trim() || "admin",
    adminPasswordHash,
    sessionSecret,
    allowedOrigins: [origin.origin],
    secureCookies: environment.NODE_ENV === "production",
    port,
    dataFile: environment.DATA_FILE ?? "./data/products.json",
  };
}
