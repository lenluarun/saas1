import type { Db } from "mongodb";
import { databaseReport } from "./database-report";
import { upgradeBookingSchema } from "../server/schema";

export const bookingUpgrade = "booking-indexes-v1";
export const bookingInspection = "booking-indexes-check-v1";
const checks = new Set([
  "invites.tenant_id+id",
  "invites.hash",
  "invites.expires",
  "event_listings.slug",
  "bookings.checkout_id",
  "bookings.verified_upi",
]);

// Return only counts. No records, identifiers or diagnostic strings travel
// through the private queue, even if repair is blocked by a missing owner.
export async function inspectBookingIndexes(db: Db) {
  const report = await databaseReport(db);
  return {
    checked: checks.size,
    missing: report.missingIndexes.filter(index => checks.has(index)).length,
    ownerless: report.withoutOwner,
  };
}

// This job accepts no collection names, keys, credentials or arbitrary commands.
// It can be retried after a partially completed build. Never drop, replace or
// weaken an index to work around a conflict or a duplicate.
export async function upgradeBookings(db: Db, stage?: (name: string) => void) {
  const before = await databaseReport(db, stage);
  const blocked = [
    [before.replica, "replica"],
    [before.verified, "verification"],
    [before.activeOwner, "active-owner"],
    [before.linkedOwner !== false, "owner-link"],
    [!before.withoutOwner, "tenant-ownership"],
  ] as const;
  for (const [ok, check] of blocked) {
    if (!ok) {
      stage?.(check);
      throw Error(
        "Verify the installation and owner accounts before upgrading",
      );
    }
  }
  const invites = db.collection("invites");
  if (before.missingIndexes.includes("invites.expires")) {
    // TTL can remove expired documents immediately. Preserve a private copy
    // before creating that index. The application never reads the archive.
    stage?.("archive");
    const archive = db.collection("invite_archive");
    for await (const invite of invites.find({})) {
      await archive.updateOne(
        { _id: invite._id },
        { $setOnInsert: invite },
        { upsert: true, writeConcern: { w: "majority" } },
      );
    }
  }
  stage?.("build");
  await upgradeBookingSchema(db);
  stage?.("expiration");
  await invites.createIndex({ expires: 1 }, { expireAfterSeconds: 0 });
  const after = await databaseReport(db, stage);
  stage?.("verification");
  if (after.missingIndexes.some((key) => checks.has(key)))
    throw Error("Booking index verification failed");
  // Only counts and fixed diagnostic labels. Preserve the first completion
  // record on redelivery, even if the first acknowledgement was lost.
  stage?.("receipt");
  await db
    .collection<{ _id: string; [key: string]: unknown }>("maintenance_history")
    .updateOne(
      { _id: bookingUpgrade },
      {
        $setOnInsert: {
          completed_at: new Date(),
          release: process.env.RELEASE || "local",
          repaired: before.missingIndexes.filter((key) => checks.has(key)),
          archivedInvites: await db
            .collection("invite_archive")
            .countDocuments(),
          after,
        },
      },
      { upsert: true, writeConcern: { w: "majority" } },
    );
  return after;
}
