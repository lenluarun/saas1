import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { MongoClient, ObjectId } from "mongodb";
import { hasVerifiedDatabase, prepareDatabase } from "../server/installation";

test("fresh setup verifies one platform owner and never skips a partial migration", async (t) => {
  const client = new MongoClient(
    process.env.MONGODB_TEST_URI || "mongodb://127.0.0.1:27017/?replicaSet=rs0",
  );
  const db = client.db("lenlu_test_" + randomUUID().replaceAll("-", ""));
  t.after(async () => {
    await db.dropDatabase();
    await client.close();
  });
  const owner = new ObjectId();
  await db
    .collection("tenants")
    .insertOne({ id: "platform", status: "active", slug: "lenlu-groups" });
  await db
    .collection("staff")
    .insertOne({
      _id: owner,
      id: "owner",
      tenant_id: "platform",
      agency: true,
      role: "owner",
      platform_role: "SUPER_ADMIN",
      email: "owner@example.invalid",
    });
  await assert.rejects(prepareDatabase(db), /required/);
  await assert.rejects(
    prepareDatabase(db, new ObjectId().toString()),
    /owner verification/,
  );
  await db.collection("migration").insertOne({ state: "importing" });
  await assert.rejects(prepareDatabase(db, owner.toString()), /empty business/);
  assert.equal(await hasVerifiedDatabase(db), false);
  await db.collection("migration").deleteOne({ state: "importing" });
  await prepareDatabase(db, owner.toString());
  assert.equal(await hasVerifiedDatabase(db), true);
  await prepareDatabase(db);
  assert.equal(await db.collection("installation").countDocuments(), 1);
  assert.equal(await db.collection("migration").countDocuments(), 0);
  assert.equal(
    (await db.collection("sessions").indexes()).find(
      (i) => i.name === "expires_1",
    )?.expireAfterSeconds,
    0,
  );
  assert.equal(
    (await db.collection("staff").indexes()).find((i) => i.name === "email_1")
      ?.unique,
    true,
  );
});
