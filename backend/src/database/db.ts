import { Logger } from "@nestjs/common";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "./schema";

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;
/** A transaction handle has the same query API as Db. */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export const DB = Symbol("DB");

export interface DbHandle {
  db: Db;
  migrate(): Promise<void>;
  close(): Promise<void>;
}

const MIGRATIONS = join(__dirname, "..", "..", "drizzle");

/**
 * Opens the database.
 *  - postgres://… / postgresql://…  → node-postgres pool (production)
 *  - pglite:memory                   → in-memory embedded Postgres (tests)
 *  - pglite:<dir>                    → embedded Postgres persisted to <dir> (local dev/demo)
 */
export async function openDatabase(url: string): Promise<DbHandle> {
  if (url.startsWith("pglite:")) {
    const { PGlite } = await import("@electric-sql/pglite");
    const { drizzle } = await import("drizzle-orm/pglite");
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    const target = url.slice("pglite:".length);
    if (target !== "memory") mkdirSync(target, { recursive: true });
    const client = target === "memory" ? new PGlite() : new PGlite(target);
    const db = drizzle(client, { schema });
    return {
      db: db as unknown as Db,
      migrate: () => migrate(db, { migrationsFolder: MIGRATIONS }),
      close: () => client.close(),
    };
  }
  const { Pool } = await import("pg");
  const { drizzle } = await import("drizzle-orm/node-postgres");
  const { migrate } = await import("drizzle-orm/node-postgres/migrator");
  const pool = new Pool({ connectionString: url.replace(/([?&])channel_binding=[^&]*&?/, "$1").replace(/[?&]$/, ""), max: 20,
    // Opening a connection to a hosted database takes about a second, so keep them between page views. Neon goes to sleep
    // (and drops its connections) after 5 idle minutes; closing ours at 4 avoids using one it has already dropped.
    keepAlive: true, idleTimeoutMillis: 4 * 60_000,
  });
  // Without this listener a connection dropped by the database while idle would stop the whole API. The pool replaces it by itself.
  pool.on("error", (err) => new Logger("Database").warn(`Idle connection lost: ${err.message}`));
  const db = drizzle(pool, { schema });
  return {
    db: db as unknown as Db,
    migrate: () => migrate(db, { migrationsFolder: MIGRATIONS }),
    close: () => pool.end(),
  };
}
