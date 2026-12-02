import { Pool as NeonPool, neonConfig } from "@neondatabase/serverless";
import type { Pool as PgPool } from "pg";

/**
 * The result shape the application needs from a database driver.
 */
export interface CatalogQueryResult<R> {
  rows: R[];
  rowCount: number | null;
}

/**
 * The single way the application talks to Postgres.
 *
 * The store never imports a driver: it receives this port. That is what lets
 * the same catalog code run on a Node server, where the connection is a
 * long-lived pool, and on a Cloudflare Worker, where every query is an
 * independent HTTPS request and nothing survives between requests.
 */
export interface CatalogDatabase {
  query<R = Record<string, unknown>>(text: string, values?: unknown[]): Promise<CatalogQueryResult<R>>;
}

/**
 * The Node driver: a long-lived `pg` pool.
 */
export class PgCatalogDatabase implements CatalogDatabase {
  private readonly pool: PgPool;

  constructor(pool: PgPool) {
    this.pool = pool;
  }

  async query<R = Record<string, unknown>>(text: string, values?: unknown[]): Promise<CatalogQueryResult<R>> {
    const result = await this.pool.query(text, values as unknown[]);
    return { rows: result.rows as R[], rowCount: result.rowCount };
  }
}

/**
 * The Worker driver: the Neon serverless driver over plain HTTPS.
 *
 * Every query travels as an independent request, so the Worker keeps no
 * database connection between requests and no isolate can inherit a broken
 * one. The pooled address is the right one here: it is the address Neon
 * publishes for serverless clients.
 */
export class NeonCatalogDatabase implements CatalogDatabase {
  private readonly pool: NeonPool;

  constructor(connectionString: string) {
    neonConfig.poolQueryViaFetch = true;
    this.pool = new NeonPool({ connectionString });
  }

  async query<R = Record<string, unknown>>(text: string, values?: unknown[]): Promise<CatalogQueryResult<R>> {
    const result = await this.pool.query(text, values as unknown[]);
    return { rows: result.rows as R[], rowCount: result.rowCount ?? null };
  }
}
