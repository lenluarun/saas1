import "dotenv/config";
import pg from "pg";
import { MongoClient } from "mongodb";
import { transfer, tables } from "./transfer";
import { stat } from "node:fs/promises";
import { initialize } from "../server/schema";
const uri = process.env.MONGODB_URI;
if (!uri) throw Error("Set destination MONGODB_URI");
const mongo = new MongoClient(uri);
const db = mongo.db(process.env.MONGODB_DB || "lenlu_bm");
const apply = process.argv.includes("--apply");
pg.types.setTypeParser(1082, (s) => s);
const pgClient = new pg.Client({
  connectionString: process.env.SOURCE_DATABASE_URL,
});
try {
  if (process.argv.includes("--init")) await initialize(db);
  else {
    if (!process.env.SOURCE_DATABASE_URL)
      throw Error("Provide a read-only SOURCE_DATABASE_URL");
    if (apply)
      for (const k of ["PG_BACKUP", "MONGO_BACKUP"]) {
        const file = await stat(process.env[k] || "");
        if (!file.isFile() || file.size === 0 || file.mode & 0o077)
          throw Error("Missing or insecure backup " + k);
      }
    await pgClient.connect();
    await pgClient.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await pgClient.query("SET LOCAL row_security=off");
    const other = (
      await pgClient.query(
        "SELECT tablename FROM pg_tables WHERE schemaname='public'",
      )
    ).rows.filter(
      (r) => ![...tables, "sessions", "portal_sessions"].includes(r.tablename),
    );
    if (other.length)
      throw Error("Unmapped source tables. Review before migrating.");
    const result = await transfer(
      async (name) =>
        (await pgClient.query('SELECT * FROM public."' + name + '"')).rows,
      db,
      apply,
    );
    await pgClient.query("ROLLBACK");
    console.log(JSON.stringify({ applied: apply, ...result }, null, 2));
  }
} finally {
  await pgClient.end();
  await mongo.close();
}
