import type { CatalogDatabase } from "../database.ts";
import { createSessionToken, readSessionId, SESSION_MAX_AGE_SECONDS } from "../security.ts";
import { LOGIN_MAX_ATTEMPTS, LOGIN_WINDOW_MS, type AdminSessions, type LoginThrottle } from "./service.ts";

/**
 * The administrator sessions and the sign-in attempts, kept in Postgres.
 *
 * A Cloudflare Worker runs many isolated instances that share nothing but
 * the database, so anything that has to survive between requests lives here.
 */

const ensured = new WeakMap<CatalogDatabase, Promise<void>>();

/**
 * Creates the two tables the sign-in needs, once per database connection.
 *
 * The statements are idempotent, so the Worker can guarantee the tables exist
 * on a fresh database without owning the migration history. The Node runtime
 * applies the same schema through the versioned migrations.
 */
export function ensureAdminTables(database: CatalogDatabase): Promise<void> {
  const existing = ensured.get(database);
  if (existing) return existing;
  const promise = (async () => {
    await database.query(`
      CREATE TABLE IF NOT EXISTS admin_sessions (
        session_id text PRIMARY KEY,
        expires_at timestamptz NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await database.query(
      "CREATE INDEX IF NOT EXISTS admin_sessions_expires_at_idx ON admin_sessions (expires_at)",
    );
    await database.query(`
      CREATE TABLE IF NOT EXISTS login_attempts (
        client_key text PRIMARY KEY,
        attempts integer NOT NULL DEFAULT 0,
        first_attempt_at timestamptz NOT NULL DEFAULT now()
      )
    `);
  })();
  ensured.set(database, promise);
  return promise;
}

interface TimestampRow {
  expires_at?: string | Date;
  first_attempt_at?: string | Date;
  attempts?: number;
}

/**
 * The sessions of the administrator, stored in Postgres.
 */
export class PostgresAdminSessions implements AdminSessions {
  private readonly database: CatalogDatabase;
  private readonly secret: string;
  private ready: Promise<void> | undefined;

  constructor(database: CatalogDatabase, secret: string) {
    this.database = database;
    this.secret = secret;
  }

  /**
   * The tables are created on the first request, never while the Worker is
   * starting: a Worker cannot open a connection in the global scope.
   */
  private ensure(): Promise<void> {
    this.ready ??= ensureAdminTables(this.database);
    return this.ready;
  }

  async issue(): Promise<string> {
    const token = createSessionToken(this.secret);
    const sessionId = readSessionId(token, this.secret);
    if (!sessionId) throw new Error("A secure session could not be created.");
    await this.ensure();
    const expiresAt = new Date(Date.now() + SESSION_MAX_AGE_SECONDS * 1000).toISOString();
    await this.database.query(
      `INSERT INTO admin_sessions (session_id, expires_at) VALUES ($1, $2::timestamptz)
       ON CONFLICT (session_id) DO UPDATE SET expires_at = EXCLUDED.expires_at`,
      [sessionId, expiresAt],
    );
    return token;
  }

  async isActive(token: string | undefined): Promise<boolean> {
    if (!token) return false;
    const sessionId = readSessionId(token, this.secret);
    if (!sessionId) return false;
    await this.ensure();
    const { rows } = await this.database.query<TimestampRow>(
      "SELECT expires_at FROM admin_sessions WHERE session_id = $1",
      [sessionId],
    );
    const row = rows[0];
    if (!row?.expires_at) return false;
    const expiresAt = toTimestamp(row.expires_at);
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
      await this.revoke(token);
      return false;
    }
    return true;
  }

  async revoke(token: string | undefined): Promise<void> {
    if (!token) return;
    const sessionId = readSessionId(token, this.secret);
    if (!sessionId) return;
    await this.ensure();
    await this.database.query("DELETE FROM admin_sessions WHERE session_id = $1", [sessionId]);
  }
}

/**
 * The sign-in rate limiter, stored in Postgres so every instance of the API
 * counts the same attempts.
 */
export class PostgresLoginThrottle implements LoginThrottle {
  private readonly database: CatalogDatabase;
  private readonly windowMs: number;
  private readonly maxAttempts: number;
  private ready: Promise<void> | undefined;

  constructor(database: CatalogDatabase, windowMs = LOGIN_WINDOW_MS, maxAttempts = LOGIN_MAX_ATTEMPTS) {
    this.database = database;
    this.windowMs = windowMs;
    this.maxAttempts = maxAttempts;
  }

  /**
   * The tables are created on the first request, never while the Worker is
   * starting: a Worker cannot open a connection in the global scope.
   */
  private ensure(): Promise<void> {
    this.ready ??= ensureAdminTables(this.database);
    return this.ready;
  }

  async retryAfterSeconds(clientKey: string, now = Date.now()): Promise<number | undefined> {
    await this.ensure();
    const { rows } = await this.database.query<TimestampRow>(
      "SELECT attempts, first_attempt_at FROM login_attempts WHERE client_key = $1",
      [clientKey],
    );
    const row = rows[0];
    if (!row?.first_attempt_at) return undefined;
    const elapsed = now - toTimestamp(row.first_attempt_at);
    if (!Number.isFinite(elapsed) || elapsed >= this.windowMs) return undefined;
    if (Number(row.attempts ?? 0) < this.maxAttempts) return undefined;
    return Math.ceil((this.windowMs - elapsed) / 1000);
  }

  async recordFailure(clientKey: string, now = Date.now()): Promise<void> {
    await this.ensure();
    const { rows } = await this.database.query<TimestampRow>(
      "SELECT attempts, first_attempt_at FROM login_attempts WHERE client_key = $1",
      [clientKey],
    );
    const row = rows[0];
    const elapsed = row?.first_attempt_at ? now - toTimestamp(row.first_attempt_at) : Number.NaN;
    const insideWindow = Number.isFinite(elapsed) && elapsed < this.windowMs;
    const attempts = insideWindow ? Number(row?.attempts ?? 0) + 1 : 1;
    const firstAttemptAt = insideWindow && row?.first_attempt_at
      ? toIsoString(row.first_attempt_at)
      : new Date(now).toISOString();
    await this.database.query(
      `INSERT INTO login_attempts (client_key, attempts, first_attempt_at) VALUES ($1, $2, $3::timestamptz)
       ON CONFLICT (client_key) DO UPDATE SET attempts = EXCLUDED.attempts, first_attempt_at = EXCLUDED.first_attempt_at`,
      [clientKey, attempts, firstAttemptAt],
    );
  }

  async reset(clientKey: string): Promise<void> {
    await this.ensure();
    await this.database.query("DELETE FROM login_attempts WHERE client_key = $1", [clientKey]);
  }
}

/**
 * Postgres returns a timestamp as a date on the socket driver and as a string
 * on the HTTP one. Both are read the same way.
 */
function toTimestamp(value: string | Date): number {
  if (value instanceof Date) return value.getTime();
  const parsed = new Date(value).getTime();
  return Number.isNaN(parsed) ? Number.NaN : parsed;
}

function toIsoString(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}
