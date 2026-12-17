import "reflect-metadata";
import { Logger } from "@nestjs/common";
import { createApp } from "./app.factory";
import { loadConfig } from "./config";
import { openDatabase } from "./database/db";

async function main() {
  const config = loadConfig();
  // The live site must never fall back to a throw-away local database (data would vanish on every restart).
  if (config.nodeEnv === "production" && config.databaseUrl.startsWith("pglite:")) {
    throw new Error("DATABASE_URL must point to the PostgreSQL database in production. Refusing to start with a local database.");
  }
  const handle = await openDatabase(config.databaseUrl);
  await handle.migrate();
  const app = await createApp(handle.db, config);
  app.enableShutdownHooks();
  await app.listen(config.port, config.host);
  new Logger("Bootstrap").log(`Aasiom School OS API on http://${config.host}:${config.port}/api/v1 (db: ${config.databaseUrl.startsWith("pglite:") ? config.databaseUrl : "postgres"})`);
  // Keep-alive for free hosting (Render sleeps a service after 15 min without inbound traffic).
  // Pings our own public URL every 6 min. Render sets RENDER_EXTERNAL_URL; KEEP_ALIVE_URL overrides it; "off" disables.
  const keepAliveUrl = process.env.KEEP_ALIVE_URL ?? (process.env.RENDER_EXTERNAL_URL ? `${process.env.RENDER_EXTERNAL_URL}/api/v1/health` : "");
  const keepAlive = keepAliveUrl && keepAliveUrl !== "off"
    ? setInterval(() => { fetch(keepAliveUrl).catch(() => { /* next tick retries */ }); }, 6 * 60 * 1000)
    : undefined;
  if (keepAlive) new Logger("KeepAlive").log(`Pinging ${keepAliveUrl} every 6 min`);
  const stop = async () => { if (keepAlive) clearInterval(keepAlive); await app.close(); await handle.close(); process.exit(0); };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
