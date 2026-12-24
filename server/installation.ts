import { ObjectId, type Db } from "mongodb";
import { initialize } from "./schema";

export const platformOwner = {
  agency: true,
  role: "owner",
  platform_role: "SUPER_ADMIN",
} as const;

// Imported platform owners may belong to a legacy tenant, not "platform".
// A normal business owner must never satisfy the platform readiness check.
export async function hasActivePlatformOwner(db: Db) {
  const owner = await db
    .collection("staff")
    .aggregate([
      { $match: platformOwner },
      { $project: { _id: 0, tenant_id: 1 } },
      {
        $lookup: {
          from: "tenants",
          localField: "tenant_id",
          foreignField: "id",
          pipeline: [
            {
              $match: {
                status: "active",
                $or: [{ expires: null }, { expires: { $gt: new Date() } }],
              },
            },
            { $project: { _id: 1 } },
          ],
          as: "active",
        },
      },
      { $match: { "active.0": { $exists: true } } },
      { $limit: 1 },
      { $project: { ok: { $literal: true } } },
    ])
    .next();
  return !!owner;
}

export async function hasVerifiedDatabase(db: Db) {
  const projection = { _id: 1 };
  return Boolean(
    (await db
      .collection("migration")
      .findOne({ state: "verified" }, { projection })) ||
    (await db
      .collection("installation")
      .findOne({ kind: "fresh", state: "verified" }, { projection })),
  );
}

export class UnverifiedDatabase extends Error {}

// Only report fixed categories. Driver messages may contain Atlas hosts,
// connection strings, identifiers or document contents.
export function databaseFailure(error: unknown) {
  if (error instanceof UnverifiedDatabase) return "unverified_database";
  const { name, code } = (error ?? {}) as { name?: string; code?: unknown };
  if (code === 18 || code === 8000) return "atlas_authentication";
  if (code === 13) return "database_permissions";
  if (code === 121) return "document_validation";
  if (code === "ENOTFOUND" || code === "EAI_AGAIN" || code === "ENODATA")
    return "dns";
  if (name === "MongoServerSelectionError") return "server_selection";
  if (name === "MongoNetworkError" || name === "MongoNetworkTimeoutError")
    return "network";
  if (name === "MongoParseError" || name === "MongoInvalidArgumentError")
    return "configuration";
  return "database_error";
}

// Explicitly reconnect after a failed initial server selection. Do not run
// schema or account provisioning as a side effect of traffic or maintenance.
export async function connectVerifiedDatabase(db: Db) {
  await db.client.connect();
  if (!(await hasVerifiedDatabase(db))) throw new UnverifiedDatabase();
}

// Only a deployment administrator can opt in to a new installation. A fresh
// workspace never substitutes for a partial import, a demo or another tenant.
export async function prepareDatabase(db: Db, initialOwner?: string) {
  if (await hasVerifiedDatabase(db)) return;
  if (!initialOwner || !ObjectId.isValid(initialOwner))
    throw Error("Database setup required");
  const collections = await db
    .listCollections({}, { nameOnly: true })
    .toArray();
  const allowed = new Set(["staff", "tenants", "audit"]);
  for (const { name } of collections) {
    if (
      !allowed.has(name) &&
      (await db.collection(name).findOne({}, { projection: { _id: 1 } }))
    )
      throw Error("Fresh installation requires an empty business database");
  }
  if (
    (await db.collection("staff").countDocuments({})) !== 1 ||
    (await db.collection("tenants").countDocuments({})) !== 1 ||
    !(await db
      .collection("tenants")
      .findOne({ id: "platform", status: "active" })) ||
    !(await db.collection("staff").findOne(
      {
        _id: new ObjectId(initialOwner),
        tenant_id: "platform",
        id: "owner",
        ...platformOwner,
      },
      { projection: { _id: 1 } },
    ))
  )
    throw Error("Initial platform owner verification failed");

  // readWrite can build indexes and create missing collections. Existing
  // collection validators are managed by the separate db:init command.
  await initialize(db, true);
  await db.collection("installation").updateOne(
    { kind: "fresh" },
    {
      $setOnInsert: {
        state: "verified",
        owner: new ObjectId(initialOwner),
        finished: new Date(),
      },
    },
    { upsert: true },
  );
}
