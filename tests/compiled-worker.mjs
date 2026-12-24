import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { MongoClient } from "mongodb";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// Test only the local replica. Never load a deployment URI or production key.
const id = randomUUID(),
  name = "lenlu_compiled_test_" + id.replaceAll("-", ""),
  uri = "mongodb://127.0.0.1:27017/?replicaSet=rs0";
const client = new MongoClient(uri);
const db = client.db(name);
const mf = new Miniflare(
  convertV4MiniflareOptions({
    workers: [
      {
        name: "lenlu-bm",
        compatibilityDate: "2026-11-01",
        compatibilityFlags: ["nodejs_compat"],
        bindings: {
          NODE_ENV: "production",
          EDGE_RUNTIME: "1",
          EDGE_LOCAL: "1",
          MONGODB_URI: uri,
          MONGODB_DB: name,
          PUBLIC_BASE_URL: "https://example.invalid",
          QR_SECRET: randomBytes(48).toString("hex"),
        },
        queueProducers: { JOBS: "lenlu-bm-jobs" },
        queueConsumers: { "lenlu-bm-jobs": { maxBatchSize: 1 } },
        durableObjects: { API: { className: "Application", useSQLite: true } },
        modules: [
          {
            type: "ESModule",
            path: "index.js",
            contents: readFileSync(
              ".cloudflare/output/v1/workers/default/bundle/index.js",
              "utf8",
            ),
          },
        ],
      },
    ],
  }),
);
try {
  const call = (path, options) =>
    mf.dispatchFetch("https://example.invalid" + path, options);
  const health = await call("/health/ready");
  console.log(
    "Worker health",
    health.status,
    (await health.text()).slice(0, 180),
  );
  assert.equal(health.status, 200);
  assert.equal((await call("/api/data")).status, 401);
  await db.collection("tenants").insertOne({
    id,
    status: "active",
    plan: "Starter",
    features: { events: true, retail: true, commerce: true },
  });
  await db
    .collection("staff")
    .insertOne({ tenant_id: id, id: "qa", role: "owner", department: "all" });
  // A single isolate can serve multiple Durable Object instances. Reusing
  // the first instance's Mongo sockets makes the second one fail readiness.
  const namespace = await mf.getDurableObjectNamespace("API", "lenlu-bm");
  const other = namespace.get(namespace.idFromName("second-instance"));
  const ready = await other.fetch("https://example.invalid/health/ready");
  assert.equal(ready.status, 200, await ready.text());
  await other.runJobs();
  await db.collection("events").insertOne({
    tenant_id: id,
    id: "public",
    name: "Public event",
    ends_at: new Date(Date.now() + 86400000),
  });
  await db.collection("event_listings").insertOne({
    tenant_id: id,
    event_id: "public",
    published: true,
  });
  const programme = "/api/portal/programme";
  const responses = await Promise.all([
    call(programme),
    other.fetch("https://example.invalid" + programme),
  ]);
  for (const response of responses) {
    assert.equal(response.status, 200);
    const { events } = await response.json();
    assert.deepEqual(events.map((e) => e.name), ["Public event"]);
    assert.deepEqual(events[0].tiers, []);
    assert.match(events[0].slug, /^public-event--[a-f0-9]{12}$/);
  }
  console.log(
    "Durable Object readiness, maintenance and programme isolation passed",
  );
  await db.collection("products").insertMany([
    { tenant_id: id, id: "qa", name: "product", stock: 10 },
    { tenant_id: "other", name: "other" },
  ]);
  // Exceed the driver's 30 second idle limit, then exercise the complete
  // cron -> queue -> Durable Object path. An archived bill proves consumption.
  await db.collection("bills").insertOne({
    tenant_id: id,
    id: "expired",
    paid_at: new Date(Date.now() - 61 * 86400000),
  });
  await new Promise((resolve) => setTimeout(resolve, 35000));
  const worker = await mf.getWorker("lenlu-bm");
  const scheduled = await worker.scheduled({ cron: "* * * * *" });
  assert.equal(scheduled.outcome, "ok");
  const archived = { tenant_id: id, id: "expired" };
  const deadline = Date.now() + 12000;
  while (!(await db.collection("bill_archive").findOne(archived))) {
    assert.ok(
      Date.now() < deadline,
      "Scheduled maintenance did not archive the paid bill",
    );
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  assert.equal(await db.collection("bills").countDocuments(archived), 0);
  const afterIdle = await other.fetch("https://example.invalid/health/ready");
  assert.equal(afterIdle.status, 200, await afterIdle.text());
  const afterJobs = await call(programme);
  assert.equal(afterJobs.status, 200);
  assert.deepEqual(
    (await afterJobs.json()).events.map((e) => e.name),
    ["Public event"],
  );
  console.log("Idle database recovery and scheduled queue maintenance passed");
  const key = randomBytes(32).toString("hex");
  await db.collection("integrations").insertOne({
    tenant_id: id,
    workspace: {
      owner: "qa",
      setup: createHash("sha256").update(key).digest("hex"),
      until: new Date(Date.now() + 60000),
    },
  });
  const rpc = async (auth, method, params = {}, code = 200) => {
    const r = await call("/api/workspace/mcp", {
      method: "POST",
      headers: {
        authorization: "Bearer " + auth,
        "content-type": "application/json",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    assert.equal(r.status, code, method);
    if (code === 200) return (await r.json()).result;
  };
  const { token } = await rpc(key, "lenlu/pair");
  await rpc(key, "lenlu/pair", {}, 401);
  await rpc(token, "initialize");
  const { tools } = await rpc(token, "tools/list");
  const names = tools[0].inputSchema.properties.sheet.enum;
  assert.equal(names.length, 19);
  const tool = async (name, args) =>
    JSON.parse(
      (await rpc(token, "tools/call", { name, arguments: args })).content[0]
        .text,
    );
  const counts = {};
  for (const sheet of names) {
    const rows = await tool("read_sheet", { sheet });
    counts[sheet] = rows.rows.length;
  }
  assert.equal(counts.Products, 1);
  await db
    .collection("products")
    .updateOne({ tenant_id: id }, { $set: { stock: 18 } });
  const inv = await tool("read_sheet", { sheet: "Inventory" });
  assert.equal(inv.rows[0][inv.fields.indexOf("stock")], 18);
  assert.ok(
    (
      await tool("sync_complete", {
        counts,
        book: "qaworkbook01",
        folder: "qafolder0123",
      })
    ).ok,
  );
  await db
    .collection("integrations")
    .updateOne({ tenant_id: id }, { $set: { "workspace.active": false } });
  await rpc(token, "initialize", {}, 401);
  console.log(
    "compiled Worker pairing, scope, all 19 sheets, changes and revocation passed",
  );
} finally {
  await mf.dispose();
  await db.dropDatabase();
  await client.close();
}
