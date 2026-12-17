import "reflect-metadata";
import { describe, it } from "node:test";
import { expect } from "expect";
import { mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { openDatabase } from "../src/database/db";
import { seed } from "../src/database/seed/seed";
import { backupDatabase, restoreDatabase, tablesInOrder } from "../src/database/backup";

const count = async (db: Awaited<ReturnType<typeof openDatabase>>["db"], t: string) =>
  Number(((await db.execute(sql.raw(`select count(*)::int as n from "${t}"`))) as unknown as { rows: { n: number }[] }).rows[0].n);

describe("backup and restore (restore drill)", () => {
  it("restores every row of every table into a new database, photos and dates included", async () => {
    const src = await openDatabase("pglite:memory");
    await src.migrate();
    await seed(src.db, { password: "Test-pass-2026", attendanceDays: 3 });
    // A binary photo and a timestamp to check exact round-trips.
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 1, 2, 3, 250, 251, 252, 0xff, 0xd9]);
    const kid = ((await src.db.execute(sql`select id from students order by id limit 1`)) as unknown as { rows: { id: string }[] }).rows[0].id;
    await src.db.execute(sql`insert into photos (id, school_id, owner_type, owner_id, mime_type, size, data, created_at) values ('ph-test', 'sch-aasiom', 'STUDENT', ${kid}, 'image/jpeg', ${jpeg.length}, ${jpeg}, '2026-12-17T08:30:15.123Z')`);

    const file = join(mkdtempSync(join(tmpdir(), "bk-")), "school.backup.gz");
    const saved = await backupDatabase(src.db, file);
    expect(statSync(file).size).toBeGreaterThan(1000);
    expect(saved.students).toBeGreaterThan(100);

    const dst = await openDatabase("pglite:memory");
    await dst.migrate();
    const restored = await restoreDatabase(dst.db, file);
    expect(restored).toEqual(Object.fromEntries(Object.entries(saved).filter(([, n]) => n > 0)));
    for (const t of await tablesInOrder(src.db)) expect([t, await count(dst.db, t)]).toEqual([t, await count(src.db, t)]);

    const ph = ((await dst.db.execute(sql`select data, created_at from photos where id = 'ph-test'`)) as unknown as { rows: { data: Uint8Array; created_at: Date | string }[] }).rows[0];
    expect(Buffer.compare(Buffer.from(ph.data), jpeg)).toBe(0);
    expect(new Date(ph.created_at).toISOString()).toBe("2026-12-17T08:30:15.123Z");

    // Never over existing data.
    await expect(restoreDatabase(dst.db, file)).rejects.toThrow(/already has school data/);
    await src.close(); await dst.close();
  });
});
