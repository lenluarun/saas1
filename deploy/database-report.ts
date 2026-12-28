import type { Db } from "mongodb";
import {
  hasActivePlatformOwner,
  hasVerifiedDatabase,
  platformOwner,
} from "../server/installation";

// Only read metadata and counts. Never initialize or seed a database during diagnosis.
export async function databaseReport(db: Db, stage?: (name: string) => void) {
  stage?.("ping");
  await db.command({ ping: 1 });
  stage?.("topology");
  // Use the driver's normal handshake database for topology discovery.
  const hello = await db.client.db("admin").command({ hello: 1 });
  const replica = Boolean(
    hello.isWritablePrimary && (hello.setName || hello.msg === "isdbgrid"),
  );
  stage?.("installation");
  const verified = await hasVerifiedDatabase(db);
  const installation = await db
    .collection("installation")
    .findOne(
      { kind: "fresh", state: "verified" },
      { projection: { owner: 1 } },
    );
  const staff = db.collection("staff");
  const staffCount = await staff.countDocuments();
  const platformOwners = await staff.countDocuments(platformOwner);
  const activeOwner = await hasActivePlatformOwner(db);
  const linkedOwner = installation
    ? !!(
        installation.owner &&
        (await staff.findOne(
          {
            _id: installation.owner,
            ...platformOwner,
            tenant_id: "platform",
            id: "owner",
          },
          { projection: { _id: 1 } },
        ))
      )
    : null;
  stage?.("owners");
  const [missing] = await db
    .collection("tenants")
    .aggregate([
      { $match: { status: "active" } },
      {
        $lookup: {
          from: "staff",
          localField: "id",
          foreignField: "tenant_id",
          pipeline: [
            { $match: { role: "owner" } },
            { $project: { _id: 1 } },
            { $limit: 1 },
          ],
          as: "owners",
        },
      },
      { $match: { "owners.0": { $exists: false } } },
      { $count: "n" },
    ])
    .toArray();
  const withoutOwner = Number(missing?.n || 0);
  const missingIndexes: string[] = [];
  stage?.("collections");
  const collections = new Set(
    (await db.listCollections({}, { nameOnly: true }).toArray()).map(
      (c) => c.name,
    ),
  );
  for (const [table, fields] of Object.entries({
    staff: ["email", "tenant_id id", "username"],
    tenants: ["id", "slug"],
    sessions: ["expires"],
    invites: ["hash", "tenant_id id", "expires"],
    event_listings: ["slug"],
    bookings: ["checkout_id", "verified_upi"],
  })) {
    stage?.("indexes-" + table);
    const indexes = collections.has(table)
      ? await db.collection(table).indexes()
      : [];
    for (const field of fields) {
      const found = indexes.some((index) => {
        if (
          Object.keys(index.key).join(" ") !== field ||
          Object.values(index.key).some((direction) => direction !== 1)
        )
          return false;
        if (field === "expires")
          return (
            index.expireAfterSeconds === 0 && !index.partialFilterExpression
          );
        if (!index.unique) return false;
        if (table === "bookings")
          return (
            JSON.stringify(index.partialFilterExpression) ===
            JSON.stringify({ [field]: { $type: "string" } })
          );
        return (
          !index.partialFilterExpression &&
          !!index.sparse ===
            (field === "username" || table === "event_listings")
        );
      });
      if (!found) missingIndexes.push(table + "." + field.replaceAll(" ", "+"));
    }
  }
  await db.collection("sessions").findOne({}, { projection: { _id: 1 } });
  return {
    connected: true,
    replica,
    verified,
    staffCount,
    platformOwners,
    activeOwner,
    linkedOwner,
    withoutOwner,
    missingIndexes,
    ready:
      replica &&
      verified &&
      activeOwner &&
      linkedOwner !== false &&
      !withoutOwner &&
      !missingIndexes.length,
  };
}
