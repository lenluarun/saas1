import pg from "pg";
import { PGlite } from "@electric-sql/pglite";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
export type Query = <T = any>(sql: string, params?: any[]) => Promise<T[]>;
if (process.env.NODE_ENV === "production") {
  if (!process.env.DATABASE_URL)
    throw Error("Set DATABASE_URL to the production PostgreSQL database");
  if (
    !process.env.PUBLIC_BASE_URL ||
    new URL(process.env.PUBLIC_BASE_URL).protocol !== "https:"
  )
    throw Error("Set PUBLIC_BASE_URL to the HTTPS application origin");
}
export const dataDir = path.resolve(process.env.DATA_DIR || ".data/live");
await mkdir(dataDir, { recursive: true });
const pool = process.env.DATABASE_URL
  ? new pg.Pool({ connectionString: process.env.DATABASE_URL })
  : null;
const local = pool ? null : new PGlite(path.join(dataDir, "postgres"));
const schema = await readFile(new URL("./schema.sql", import.meta.url), "utf8");
if (pool) await pool.query(schema);
else await local!.exec(schema);
export const query: Query = async (sql, params = []) =>
  pool
    ? (await pool.query(sql, params)).rows
    : (await local!.query(sql, params)).rows;
export async function transaction<T>(
  tenant: string | null,
  fn: (q: Query) => Promise<T>,
): Promise<T> {
  async function run(q: Query) {
    if (tenant) {
      await q("SELECT set_config('app.tenant_id',$1,true)", [tenant]);
      await q("SET LOCAL ROLE tillmark_tenant");
    }
    return fn(q);
  }
  if (!pool)
    return local!.transaction(async (tx) =>
      run(async (s, p = []) => (await tx.query(s, p)).rows as any[]),
    );
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const x = await run(async (s, p) => (await c.query(s, p)).rows);
    await c.query("COMMIT");
    return x;
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}
export async function audit(
  q: Query,
  t: string,
  who: string,
  action: string,
  subject: string,
) {
  await q(
    "INSERT INTO audit(tenant_id,actor,action,subject) VALUES($1,$2,$3,$4)",
    [t, who, action, subject],
  );
}
