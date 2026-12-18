/**
 * Database CLI:  migrate | seed | reset
 *   npm run db:migrate   apply migrations
 *   npm run db:seed      migrate, then load the synthetic demo school (empty database only)
 *   npm run db:reset     drop everything, migrate and seed again
 *   npm run db:import-forms -- <dir> --replace-all-students|--add-new-students [--rotate-demo-passwords]
 *                        load the transcribed admission forms (replace all, or add new ones; see import-forms.ts)
 *   npm run db:import-fees -- <plan.json> [--apply]   load fee registers (dry run unless --apply; see import-fees.ts)
 *   npm run db:import-form-ids -- <plan.json> [--apply]   caste and full Aadhaar from the forms (see import-form-ids.ts)
 *   npm run db:backup [-- --out <file>]   save the whole database to a .backup.gz file
 *   npm run db:restore -- <file>          load a backup into a new, empty database
 */
import { rmSync } from "node:fs";
import { sql } from "drizzle-orm";
import { loadConfig } from "../config";
import { openDatabase } from "./db";
import { runImportCli } from "./import-forms";
import { runImportFeesCli } from "./import-fees";
import { runImportFormIdsCli } from "./import-form-ids";
import { backupDatabase, defaultBackupFile, restoreDatabase } from "./backup";
import { seed } from "./seed/seed";

async function main() {
  const cmd = process.argv[2];
  const config = loadConfig();
  if (!["migrate", "seed", "reset", "import-forms", "import-fees", "import-form-ids", "backup", "restore"].includes(cmd)) throw new Error("usage: cli.ts migrate|seed|reset|import-forms|import-fees|import-form-ids|backup|restore");
  if (cmd === "reset" && config.nodeEnv === "production") throw new Error("Refusing to reset a production database");

  if (cmd === "reset" && config.databaseUrl.startsWith("pglite:") && config.databaseUrl !== "pglite:memory") {
    rmSync(config.databaseUrl.slice("pglite:".length), { recursive: true, force: true });
  }
  const handle = await openDatabase(config.databaseUrl);
  try {
    if (cmd === "reset" && !config.databaseUrl.startsWith("pglite:")) {
      await handle.db.execute(sql`drop schema if exists drizzle cascade`);
      await handle.db.execute(sql`drop schema public cascade`);
      await handle.db.execute(sql`create schema public`);
    }
    if (cmd === "backup") {
      const i = process.argv.indexOf("--out");
      const file = i > 0 ? process.argv[i + 1] : defaultBackupFile();
      const t = Date.now();
      const counts = await backupDatabase(handle.db, file);
      const total = Object.values(counts).reduce((a, n) => a + n, 0);
      console.log(`Saved ${total} rows from ${Object.keys(counts).length} tables to ${file} in ${((Date.now() - t) / 1000).toFixed(1)}s (students: ${counts.students ?? 0}, photos: ${counts.photos ?? 0}).`);
      console.log("This file contains every family's personal data. Keep it in a safe, private place and delete old copies.");
      return;
    }
    await handle.migrate();
    console.log("Migrations applied.");
    if (cmd === "restore") {
      const file = process.argv[3];
      if (!file) throw new Error("usage: npm run db:restore -- <backup file>");
      const counts = await restoreDatabase(handle.db, file);
      console.log(`Restored ${Object.values(counts).reduce((a, n) => a + n, 0)} rows (students: ${counts.students ?? 0}, photos: ${counts.photos ?? 0}). Row counts match the backup.`);
      return;
    }
    if (cmd === "import-forms") await runImportCli(handle.db, process.argv.slice(3));
    if (cmd === "import-fees") await runImportFeesCli(handle.db, process.argv.slice(3));
    if (cmd === "import-form-ids") await runImportFormIdsCli(handle.db, process.argv.slice(3), config.aadhaarKey);
    if (cmd === "seed" || cmd === "reset") {
      const password = process.env.SEED_DEMO_PASSWORD || "Aasiom@2026";
      const t = Date.now();
      const r = await seed(handle.db, { password });
      console.log(`Seeded ${r.students} students, ${r.staff} staff, ${r.attendanceRows} attendance rows in ${((Date.now() - t) / 1000).toFixed(1)}s.`);
      console.log(`Demo accounts (password from SEED_DEMO_PASSWORD${process.env.SEED_DEMO_PASSWORD ? "" : ", default Aasiom@2026"}):\n  ${r.accounts.join("\n  ")}`);
    }
  } finally {
    await handle.close();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
