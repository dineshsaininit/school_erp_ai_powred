/**
 * Whole-database backup and restore (handoff P0-13).
 *
 *   npm run db:backup                          -> .data/backups/school-os-<date-time>.backup.gz
 *   npm run db:backup -- --out <file>
 *   npm run db:restore -- <file>               into an EMPTY database only (never over a school's data)
 *
 * Format: gzip of newline-delimited JSON. Line 1 is a header; every other line is one chunk of rows of one
 * table, as Postgres itself renders them (row_to_json), so every column type round-trips through Postgres'
 * own input functions on restore (json_populate_recordset). Tables are restored parent-first by foreign key.
 * The file holds every family's personal data: keep it encrypted / offline and delete old copies.
 */
import { createReadStream, createWriteStream, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { createGunzip, createGzip } from "node:zlib";
import { sql } from "drizzle-orm";
import type { Db } from "./db";

export const BACKUP_FORMAT = "school-os-backup/1";
const CHUNK = 200;
/** Tables that belong to the migration tool, not the school. */
const SKIP = new Set(["__drizzle_migrations"]);

type Rows<T> = { rows: T[] } | T[];
const rowsOf = <T>(r: Rows<T>): T[] => (Array.isArray(r) ? r : r.rows);
const ident = (name: string) => `"${name.replace(/"/g, '""')}"`;

/** Public tables, parents before children (foreign keys), so a restore never breaks a reference. */
export async function tablesInOrder(db: Db): Promise<string[]> {
  const tables = rowsOf(await db.execute(sql`select table_name as t from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by table_name`) as Rows<{ t: string }>)
    .map((r) => r.t).filter((t) => !SKIP.has(t));
  const fks = rowsOf(await db.execute(sql`
    select tc.table_name as child, ccu.table_name as parent
    from information_schema.table_constraints tc
    join information_schema.constraint_column_usage ccu on ccu.constraint_name = tc.constraint_name and ccu.table_schema = tc.table_schema
    where tc.constraint_type = 'FOREIGN KEY' and tc.table_schema = 'public'`) as Rows<{ child: string; parent: string }>);
  const deps = new Map(tables.map((t) => [t, new Set<string>()]));
  for (const { child, parent } of fks) if (child !== parent && deps.has(child) && deps.has(parent)) deps.get(child)!.add(parent);
  const out: string[] = [], done = new Set<string>();
  while (out.length < tables.length) {
    const ready = tables.filter((t) => !done.has(t) && [...deps.get(t)!].every((p) => done.has(p)));
    if (!ready.length) throw new Error(`Foreign keys form a cycle between: ${tables.filter((t) => !done.has(t)).join(", ")}`);
    for (const t of ready) { out.push(t); done.add(t); }
  }
  return out;
}

async function lastMigration(db: Db): Promise<string> {
  try {
    const r = rowsOf(await db.execute(sql`select hash, created_at from drizzle.__drizzle_migrations order by created_at desc limit 1`) as Rows<{ created_at: string | number }>);
    return String(r[0]?.created_at ?? "");
  } catch { return ""; }
}

/** Writes the whole database to `file`. Returns row counts per table. */
export async function backupDatabase(db: Db, file: string): Promise<Record<string, number>> {
  mkdirSync(dirname(file), { recursive: true });
  const gz = createGzip();
  const out = createWriteStream(file, { mode: 0o600 });
  gz.pipe(out);
  const write = (line: string) => new Promise<void>((res) => (gz.write(line + "\n") ? res() : gz.once("drain", res)));
  const tables = await tablesInOrder(db);
  await write(JSON.stringify({ format: BACKUP_FORMAT, createdAt: new Date().toISOString(), migration: await lastMigration(db), tables }));
  const counts: Record<string, number> = {};
  for (const t of tables) {
    counts[t] = 0;
    // Stable order (ctid) so paging never skips or repeats a row while nothing else writes.
    for (let offset = 0; ; offset += CHUNK) {
      const r = rowsOf(await db.execute(sql.raw(`select coalesce(json_agg(row_to_json(x)), '[]'::json) as rows from (select * from ${ident(t)} order by ctid limit ${CHUNK} offset ${offset}) x`)) as Rows<{ rows: unknown[] | string }>);
      const rows = typeof r[0].rows === "string" ? (JSON.parse(r[0].rows) as unknown[]) : r[0].rows;
      if (!rows.length) break;
      counts[t] += rows.length;
      await write(JSON.stringify({ table: t, rows }));
      if (rows.length < CHUNK) break;
    }
  }
  await write(JSON.stringify({ end: true, counts }));
  await new Promise<void>((res, rej) => { out.on("finish", res); out.on("error", rej); gz.end(); });
  return counts;
}

/** Restores a backup into an empty, migrated database. Refuses if the database already has a school. */
export async function restoreDatabase(db: Db, file: string): Promise<Record<string, number>> {
  const has = rowsOf(await db.execute(sql`select count(*)::int as n from schools`) as Rows<{ n: number }>);
  if (Number(has[0].n) > 0) throw new Error("This database already has school data. Restore only into a new, empty database.");
  const known = new Set(await tablesInOrder(db));
  let header: { format?: string; tables?: string[] } | null = null;
  let end: { counts: Record<string, number> } | null = null;
  const counts: Record<string, number> = {};
  await db.transaction(async (tx) => {
    // Open the file only now: lines read before the loop starts would otherwise be lost.
    const lines = createInterface({ input: createReadStream(file).pipe(createGunzip()), crlfDelay: Infinity });
    for await (const line of lines) {
      if (!line.trim()) continue;
      const rec = JSON.parse(line) as { format?: string; tables?: string[]; table?: string; rows?: unknown[]; end?: boolean; counts?: Record<string, number> };
      if (!header) {
        if (rec.format !== BACKUP_FORMAT) throw new Error("This is not a School OS backup file");
        header = rec;
        continue;
      }
      if (rec.end) { end = { counts: rec.counts ?? {} }; continue; }
      const t = rec.table!;
      if (!known.has(t)) throw new Error(`The backup has a table this database does not know (${t}). Run the migrations first.`);
      // Rows travel as one bound parameter; Postgres converts every value back to its column type. Only the columns
      // the backup has are listed, so a backup from an older version restores into a newer one (new columns get
      // their defaults).
      const cols = [...new Set((rec.rows as Record<string, unknown>[]).flatMap((r) => Object.keys(r)))].map(ident).join(", ");
      try {
        await tx.execute(sql`insert into ${sql.raw(ident(t))} (${sql.raw(cols)}) select ${sql.raw(cols)} from json_populate_recordset(null::${sql.raw(ident(t))}, ${JSON.stringify(rec.rows)}::json)`);
      } catch (e) {
        // Never print the rows themselves (they hold personal data and password hashes): only the database's reason.
        let cause: unknown = e;
        while (cause && typeof cause === "object" && "cause" in cause && (cause as { cause?: unknown }).cause) cause = (cause as { cause: unknown }).cause;
        throw new Error(`Restore stopped at table ${t}: ${cause instanceof Error ? cause.message : "database error"}. Nothing was saved.`);
      }
      counts[t] = (counts[t] ?? 0) + rec.rows!.length;
    }
    if (!header || !end) throw new Error("The backup file is incomplete");
    const expected = (end as { counts: Record<string, number> }).counts;
    for (const [t, n] of Object.entries(expected)) if ((counts[t] ?? 0) !== n) throw new Error(`Row count mismatch for ${t}: file says ${n}, restored ${counts[t] ?? 0}`);
  });
  return counts;
}

export const defaultBackupFile = () => join(".data", "backups", `school-os-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}.backup.gz`);
