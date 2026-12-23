import { ObjectId, type Db } from "mongodb";
import { initialize } from "./schema";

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
        agency: true,
        role: "owner",
        platform_role: "SUPER_ADMIN",
      },
      { projection: { _id: 1 } },
    ))
  )
    throw Error("Initial platform owner verification failed");

  // readWrite can build indexes and create missing collections. Existing
  // collection validators are managed by the separate db:init command.
  await initialize(db, true);
  await db
    .collection("installation")
    .updateOne(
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
