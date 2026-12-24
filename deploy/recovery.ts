import { ObjectId, type Db } from "mongodb";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { platformOwner } from "../server/installation";

// Administrative utility only. No HTTP route, automatic execution or inferred
// identities. The operator must independently verify every replacement owner.
export class RecoveryError extends Error {}
const roster = z
  .array(
    z
      .object({
        tenant_id: z.string().min(1).max(100),
        name: z.string().trim().min(1).max(80),
        email: z.string().trim().email().max(250).toLowerCase(),
        username: z
          .string()
          .trim()
          .regex(/^[A-Za-z0-9._-]{1,80}$/)
          .toLowerCase()
          .optional(),
      })
      .strict(),
  )
  .min(1);

export async function recoveryPlan(db: Db, ownerId: string, input: unknown) {
  const result = roster.safeParse(input);
  if (!result.success || !ObjectId.isValid(ownerId))
    throw new RecoveryError("Invalid private recovery settings");
  const rows = result.data;
  if (
    new Set(rows.map((r) => r.email)).size !== rows.length ||
    new Set(rows.map((r) => r.tenant_id)).size !== rows.length ||
    rows.some((r) => r.username && r.tenant_id !== "platform")
  )
    throw new RecoveryError("Check duplicate accounts or unexpected usernames");
  const owner = new ObjectId(ownerId);
  const projection = { _id: 1 };
  if (
    !(await db
      .collection("installation")
      .findOne({ kind: "fresh", state: "verified", owner }, { projection })) ||
    (await db.collection("migration").findOne({}, { projection }))
  )
    throw new RecoveryError("The verified installation does not match");
  if (await db.collection("staff").findOne({}, { projection }))
    throw new RecoveryError("Staff directory is not empty");
  const tenants = await db
    .collection("tenants")
    .find(
      {
        status: "active",
        $or: [{ expires: null }, { expires: { $gt: new Date() } }],
      },
      { projection: { _id: 0, id: 1 } },
    )
    .toArray();
  const ids = new Set(tenants.map((t) => t.id));
  if (
    !ids.has("platform") ||
    ids.size !== rows.length ||
    rows.some((r) => !ids.has(r.tenant_id))
  )
    throw new RecoveryError("Supply one verified owner per active workspace");
  return rows.map((row) => ({
    ...row,
    id: "owner",
    department: "all",
    ...(row.tenant_id === "platform"
      ? { _id: owner, ...platformOwner }
      : { role: "owner", agency: false }),
  }));
}

// Run only in a maintenance window. Recheck the empty directory inside the
// transaction and invalidate previous grants before reusing any operator IDs.
export async function installOwners(
  db: Db,
  ownerId: string,
  input: unknown,
  hashes: string[],
) {
  const owners = await recoveryPlan(db, ownerId, input);
  if (
    owners.length !== hashes.length ||
    hashes.some((h) => !/^[a-f0-9]{32}:[a-f0-9]{128}$/.test(h))
  )
    throw new RecoveryError("Invalid password material");
  await db.client.withSession((session) =>
    session.withTransaction(
      async () => {
        const options = { session, projection: { _id: 1 } };
        if (
          (await db.collection("staff").findOne({}, options)) ||
          !(await db
            .collection("installation")
            .findOne(
              {
                kind: "fresh",
                state: "verified",
                owner: new ObjectId(ownerId),
              },
              options,
            ))
        )
          throw new RecoveryError("Recovery state changed");
        const now = new Date();
        for (const [collection, filter] of [
          ["sessions", { kind: "staff" }],
          ["invites", { used: false }],
          ["password_resets", {}],
        ] as const)
          await db
            .collection(collection)
            .updateMany(
              { ...filter, expires: { $gt: now } },
              { $set: { expires: now } },
              { session },
            );
        await db.collection("staff").insertMany(
          owners.map((o, i) => ({ ...o, password: hashes[i] })),
          { session },
        );
        await db.collection("audit").insertMany(
          owners.map((o) => ({
            tenant_id: o.tenant_id,
            id: randomUUID(),
            actor: "deployment administrator",
            action: "owner.reprovisioned",
            subject: "owner",
            created_at: now,
          })),
          { session },
        );
      },
      { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } },
    ),
  );
}
