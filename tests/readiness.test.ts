import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { MongoClient, ObjectId } from "mongodb";
import { databaseReport } from "../deploy/database-report";
import { initialize } from "../server/schema";
import {
  connectVerifiedDatabase,
  databaseFailure,
  hasActivePlatformOwner,
  platformOwner,
  UnverifiedDatabase,
} from "../server/installation";

test("preflight detects a verified installation with missing staff and never changes the database", async (t) => {
  const client = new MongoClient(
    process.env.MONGODB_TEST_URI || "mongodb://127.0.0.1:27017/?replicaSet=rs0",
    { monitorCommands: true },
  );
  const db = client.db("lenlu_test_" + randomUUID().replaceAll("-", ""));
  t.after(async () => {
    await db.dropDatabase();
    await client.close();
  });
  await assert.rejects(connectVerifiedDatabase(db), UnverifiedDatabase);
  assert.deepEqual(await db.listCollections().toArray(), []);
  const owner = new ObjectId();
  await db
    .collection("installation")
    .insertOne({ kind: "fresh", state: "verified", owner });
  await db
    .collection("tenants")
    .insertOne({ id: "platform", status: "active" });
  await connectVerifiedDatabase(db);
  const commands = new Set<string>();
  client.on("commandStarted", (event) => commands.add(event.commandName));
  const report = await databaseReport(db);
  assert.equal(report.ready, false);
  assert.equal(report.verified, true);
  assert.equal(report.connected, true);
  assert.equal(report.linkedOwner, false);
  assert.equal(report.staffCount, 0);
  assert.equal(report.withoutOwner, 1);
  assert.ok(report.missingIndexes.includes("bookings.verified_upi"));
  for (const cmd of commands)
    assert.ok(
      [
        "ping",
        "hello",
        "find",
        "aggregate",
        "listCollections",
        "listIndexes",
        "getMore",
      ].includes(cmd),
      cmd,
    );
  assert.deepEqual(
    (await db.listCollections().toArray()).map((c) => c.name).sort(),
    ["installation", "tenants"],
  );
  await db.collection("staff").insertOne({
    _id: owner,
    tenant_id: "platform",
    id: "owner",
    agency: true,
    role: "owner",
    email: "admin@example.invalid",
    name: "Owner",
    password: "test-only",
  });
  assert.equal(await hasActivePlatformOwner(db), false);
  await db
    .collection("staff")
    .updateOne({ _id: owner }, { $set: platformOwner });
  await initialize(db, true);
  assert.equal((await databaseReport(db)).ready, true);
  await db
    .collection("tenants")
    .updateOne({ id: "platform" }, { $set: { expires: new Date(0) } });
  assert.equal(await hasActivePlatformOwner(db), false);
  await db
    .collection("tenants")
    .updateOne(
      { id: "platform" },
      { $set: { status: "suspended", expires: null } },
    );
  assert.equal(await hasActivePlatformOwner(db), false);
  await db
    .collection("tenants")
    .updateOne(
      { id: "platform" },
      { $set: { id: "legacy", status: "active" } },
    );
  assert.equal(await hasActivePlatformOwner(db), false);
  await db
    .collection("staff")
    .updateOne({ _id: owner }, { $set: { tenant_id: "legacy" } });
  assert.equal(await hasActivePlatformOwner(db), true);
  assert.equal((await databaseReport(db)).ready, false);
  await db.collection("installation").deleteOne({ kind: "fresh" });
  await db.collection("migration").insertOne({ state: "verified" });
  assert.equal((await databaseReport(db)).ready, true);
});
test("diagnostics do not disclose driver messages, credentials or hosts", () => {
  for (const [error, reason] of [
    [new UnverifiedDatabase(), "unverified_database"],
    [{ name: "MongoServerSelectionError" }, "server_selection"],
    [{ code: 18 }, "atlas_authentication"],
    [{ code: 13 }, "database_permissions"],
    [{ code: "ENOTFOUND" }, "dns"],
    [{ name: "secret", code: "secret" }, "database_error"],
  ] as const) {
    Object.assign(error, { message: "private value" });
    assert.equal(databaseFailure(error), reason);
  }
});

test("privately reissuing verified owners is atomic, rejects unsafe rosters and invalidates prior access", async (t) => {
  const { recoveryPlan, installOwners } = await import("../deploy/recovery");
  const { hashPassword, checkPassword } = await import("../server/passwords");
  const client = new MongoClient(
    process.env.MONGODB_TEST_URI || "mongodb://127.0.0.1:27017/?replicaSet=rs0",
  );
  const db = client.db("lenlu_test_" + randomUUID().replaceAll("-", ""));
  t.after(async () => {
    await db.dropDatabase();
    await client.close();
  });
  const owner = new ObjectId(),
    id = owner.toHexString();
  const roster = [
    {
      name: "Platform",
      email: "admin@example.invalid",
      tenant_id: "platform",
      username: "PrimaryOwner",
    },
    { name: "Business", email: "business@example.invalid", tenant_id: "shop" },
  ];
  await db
    .collection("installation")
    .insertOne({ kind: "fresh", state: "verified", owner });
  await db
    .collection("tenants")
    .insertMany(
      roster.map((r) => ({
        id: r.tenant_id,
        status: "active",
        name: r.name,
        slug: r.tenant_id,
      })),
    );
  const expires = new Date(Date.now() + 3600000);
  await db.collection("sessions").insertMany([
    { kind: "staff", expires },
    { kind: "portal", expires },
  ]);
  await db.collection("invites").insertOne({ used: false, expires });
  await db.collection("password_resets").insertOne({ expires });
  await initialize(db, true);
  await assert.rejects(
    recoveryPlan(db, new ObjectId().toString(), roster),
    /does not match/,
  );
  await assert.rejects(recoveryPlan(db, id, [roster[0]]), /per active/);
  await assert.rejects(
    recoveryPlan(db, id, [roster[0], { ...roster[1], agency: true }]),
    /Invalid/,
  );
  await assert.rejects(
    recoveryPlan(db, id, [roster[0], { ...roster[1], email: roster[0].email }]),
    /duplicate/,
  );
  assert.equal((await recoveryPlan(db, id, roster)).length, 2);
  assert.equal(await db.collection("staff").countDocuments(), 0);
  const passwords = [randomUUID(), randomUUID()];
  const hashes = await Promise.all(passwords.map(hashPassword));
  await db.command({ collMod: "audit", validator: { action: "blocked" } });
  await assert.rejects(installOwners(db, id, roster, hashes), /validation/i);
  assert.equal(await db.collection("staff").countDocuments(), 0);
  assert.equal(await db.collection("sessions").countDocuments({ expires }), 2);
  await db.command({ collMod: "audit", validator: {} });
  await installOwners(db, id, roster, hashes);
  assert.equal((await databaseReport(db)).ready, true);
  const admin = await db.collection("staff").findOne({ _id: owner });
  assert.equal(admin?.platform_role, "SUPER_ADMIN");
  assert.equal(admin?.username, "primaryowner");
  assert.ok(await checkPassword(passwords[0], admin?.password));
  const normal = await db.collection("staff").findOne({ tenant_id: "shop" });
  assert.equal(normal?.agency, false);
  assert.equal(normal?.platform_role, undefined);
  assert.ok(await checkPassword(passwords[1], normal?.password));
  assert.equal(
    await db.collection("sessions").countDocuments({ kind: "portal", expires }),
    1,
  );
  assert.equal(
    await db.collection("sessions").countDocuments({ kind: "staff", expires }),
    0,
  );
  assert.equal(await db.collection("invites").countDocuments({ expires }), 0);
  assert.equal(
    await db.collection("password_resets").countDocuments({ expires }),
    0,
  );
  assert.equal(
    await db
      .collection("audit")
      .countDocuments({ action: "owner.reprovisioned" }),
    2,
  );
  await assert.rejects(installOwners(db, id, roster, hashes), /not empty/);
});
