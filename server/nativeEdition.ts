import type { Request } from "express";
import { connection } from "./db";
import { protect, reveal } from "./crypto";
import { SheetStore, type Tables } from "./sheetStore";

export type Edition = "local" | "cloud";
export function edition(req: Request) {
  const mode = req.get("X-BM-Edition");
  if (!connection().control || req.get("X-BM-Client") !== "native") return;
  if (mode === "local" || mode === "cloud") return mode;
}

// The cloud edition is opt-in at deployment. Never fall back to the site,
// the account directory or an existing Sheets workspace when unconfigured.
export function cloudDatabase() {
  const name = process.env.BM_CLOUD_DB || "";
  if (!connection().control || !/^lenlu_bm_cloud(?:_[a-z0-9]+)?$/.test(name) ||
    name === (process.env.MONGODB_DB || "lenlu_bm")) return;
  return connection().client.db(name);
}
type CloudState = { _id: string; revision: number; sealed: string };
// A configured database handle does not prove that the BM account can read
// its workspaces. Use an empty key set to check find permission without
// retrieving tenant records, creating a collection or testing a live write.
export async function cloudReadable() {
  try {
    const db = cloudDatabase();
    if (!db) return false;
    await db.collection<CloudState>("workspaces").findOne(
      {_id: {$in: []}}, {projection: {_id: 1}, maxTimeMS: 3000},
    );
    return true;
  } catch {
    return false;
  }
}

export async function openCloud(tenant: string) {
  const db = cloudDatabase();
  if (!db) throw Error("Cloud storage unavailable");
  const collection = db.collection<CloudState>("workspaces");
  const record = await collection.findOne({_id:tenant});
  let revision = 0;
  let tables: Tables = {};
  if (record) {
    const payload = JSON.parse(reveal(record.sealed));
    if (payload.tenant !== tenant || payload.revision !== record.revision ||
      !Number.isSafeInteger(record.revision) || record.revision < 1) throw Error("Invalid cloud snapshot");
    tables = payload.tables;
    revision = record.revision;
  }
  return new SheetStore(tenant, tables, async next => {
    const body = JSON.stringify({tenant,revision:revision+1,tables:next});
    if (Buffer.byteLength(body) > 8*1024*1024) throw Error("Cloud snapshot too large");
    const sealed = protect(body);
    if (!revision) {
      await collection.insertOne({_id:tenant,revision:1,sealed});
    } else {
      const result = await collection.updateOne({_id:tenant,revision},
        {$set:{sealed},$inc:{revision:1}});
      if (result.modifiedCount !== 1) throw Error("Cloud revision conflict");
    }
    revision++;
  });
}
