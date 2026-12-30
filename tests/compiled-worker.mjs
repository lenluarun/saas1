import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { MongoClient, ObjectId } from "mongodb";
import { randomUUID, randomBytes, createHash, scryptSync } from "node:crypto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// Test only the local replica. Never load a deployment URI or production key.
const id = randomUUID(),
  name = "lenlu_compiled_test_" + id.replaceAll("-", ""),
  uri = "mongodb://127.0.0.1:27017/?replicaSet=rs0";
const client = new MongoClient(uri);
const db = client.db(name);
const control = client.db("lenlu_bm_control_"+id.replaceAll("-",""));
// Optional two-worker test with sibling OGD's dry-run bundle. No live delivery.
const checkMail = process.argv.includes("--ogd-reset");
const inbox = [];
const ogd = checkMail ? [{
  name:"ogd", compatibilityDate:"2026-03-01", compatibilityFlags:["nodejs_compat","fetch_redirect_error"],
  bindings:{RESEND_API_KEY:randomUUID(), RESEND_FROM:"reset@example.invalid"},
  modules:[{type:"ESModule",path:"ogd.js",contents:readFileSync("../ogd/build/worker/worker.js","utf8")}],
  outboundService:async req=>{
    if(req.url !== "https://api.resend.com/emails" || req.method !== "POST")
      return new Response(null,{status:403});
    inbox.push(await req.json());
    return Response.json({id:randomUUID()});
  }
}] : [];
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
          RELEASE: "local-release",
          EDGE_LOCAL: "1",
          MONGODB_URI: uri,
          MONGODB_DB: name,
          BM_CONTROL_DB: control.databaseName,
          BM_CLOUD_DB: "lenlu_bm_cloud_"+id.replaceAll("-",""),
          BM_CONTROL_URI: uri,
          PUBLIC_BASE_URL: "https://example.invalid",
          QR_SECRET: randomBytes(48).toString("hex"),
        },
        serviceBindings:{
          ASSETS:async()=>new Response(readFileSync(".cloudflare/output/v1/workers/default/assets/index.html","utf8"),{headers:{"content-type":"text/html"}}),
          ...(checkMail ? {OGD_RESET_MAIL:{name:"ogd",entrypoint:"BmResetMail"}} : {})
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
      ...ogd,
    ],
  }),
);
try {
  const call = (path, options) =>
    mf.dispatchFetch("https://example.invalid" + path, options);
  const post = (path, body, cookie = "") =>
    call(path, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify(body),
    });
  // EDGE_LOCAL allows the loopback URI, but must not bypass production checks.
  assert.equal((await call("/health/database")).status, 200);
  const unverified = await call("/health/ready");
  assert.equal(unverified.status, 503);
  assert.equal(unverified.headers.get("retry-after"), "1");
  assert.equal((await call("/health/public")).status, 503);
  assert.deepEqual(await db.listCollections().toArray(), []);
  assert.equal((await call("/api/data")).status, 401);
  const tenant = {
    id,
    status: "active",
    plan: "Starter",
    name: "Local shop",
    brand: { currency: "INR" },
    features: { events: true, retail: true, commerce: true },
  };
  await db
    .collection("tenants")
    .insertMany([tenant, { ...tenant, id: "platform", name: "Test platform" }]);
  const ownerId = new ObjectId();
  await db.collection("installation").insertOne({
    kind: "fresh",
    state: "verified",
    owner: ownerId,
  });
  await new Promise((resolve) => setTimeout(resolve, 1100));
  const missing = await call("/health/ready");
  assert.equal(missing.status, 503);
  assert.equal((await call("/health/ready/")).status, 503);
  const catalogue = await call("/health/public");
  assert.equal(catalogue.status, 200);
  assert.equal(catalogue.headers.get("cache-control"), "no-store");
  assert.equal(await catalogue.text(), "OK");
  assert.equal(missing.headers.get("cache-control"), "no-store");
  assert.equal((await call("/health/database")).status, 200);
  assert.equal((await call("/api/public/plans")).status, 200);
  assert.deepEqual(await (await call("/api/mode")).json(), {
    demo: false,
    setup: false,
    brand: null,
    available: false,
  });
  assert.equal((await post("/api/login", {})).status, 503);
  assert.equal((await post("/api/setup", {})).status, 404);
  for (const col of ["staff", "sessions", "login_history", "limits"])
    assert.equal(await db.collection(col).countDocuments(), 0);
  const password = randomUUID(),
    salt = randomBytes(16).toString("hex"),
    hash = salt + ":" + scryptSync(password, salt, 64).toString("hex");
  await db.collection("staff").insertOne({
    tenant_id: id,
    id: "qa",
    role: "owner",
    department: "all",
    email: "Employee@example.invalid",
    password: hash,
    agency: false,
  });
  assert.equal((await call("/health/ready")).status, 503);
  await db.collection("staff").insertOne({
    _id: ownerId,
    tenant_id: "platform",
    id: "owner",
    agency: true,
    role: "owner",
    platform_role: "SUPER_ADMIN",
    department: "all",
    email: "owner@example.invalid",
    username: "PrimaryOwner",
    password: hash,
  });
  assert.equal((await call("/health/ready")).status, 200);
  const nativeHeaders = {"X-BM-Client":"native"};
  async function probe(expected) {
    const r = await call("/api/native/ready", {headers:nativeHeaders});
    assert.equal(r.status, expected);
    assert.match(r.headers.get("cache-control"), /no-store/);
    if (expected === 200) assert.deepEqual(await r.json(), {storage:"sheets", schema:1});
    else if (expected === 409) {
      assert.equal((await r.json()).code, "BM_SETUP_REQUIRED");
      assert.equal(r.headers.get("retry-after"), null);
      assert.equal(r.headers.get("set-cookie"), null);
    }
    else assert.equal(r.headers.get("retry-after"), "15");
  }
  await probe(409); // A website account cannot finish private enrollment.
  const emptyLogin = await call("/api/login", {method:"POST",headers:{
    ...nativeHeaders, "content-type":"application/json"
  },body:JSON.stringify({email:"employee@example.invalid",password})});
  assert.equal(emptyLogin.status,409);
  assert.equal((await emptyLogin.json()).code, "BM_SETUP_REQUIRED");
  assert.equal(emptyLogin.headers.get("set-cookie"), null);
  // The empty private directory must not take the website offline.
  for (const path of ["/health/public", "/health/ready"])
    assert.equal((await call(path)).status, 200);
  assert.equal((await (await call("/api/mode")).json()).available, undefined);
  for (const col of ["sessions","login_history","limits"])
    assert.equal(await control.collection(col).countDocuments(),0);
  for (const col of ["audit", "tenants"]) {
    const {insertedId} = await control.collection(col).insertOne({id: "prior"});
    await probe(503); // A partially cleared directory must not reopen setup.
    await control.collection(col).deleteOne({_id: insertedId});
  }
  await control.collection("staff").insertMany(await db.collection("staff").find({}).toArray());
  await probe(503); // Orphan staff
  await control.collection("staff").updateOne({id:"qa"},{$set:{disabled:true}});
  await control.collection("tenants").insertOne({...tenant,name:"Native shop"});
  await probe(503);
  await control.collection("staff").updateOne({id:"qa"},{$set:{disabled:false}});
  await probe(200);
  for(const storage of ["local","cloud"]){
    const response=await call("/api/native/ready",{headers:{...nativeHeaders,"X-BM-Edition":storage}});
    assert.equal(response.status,200);
    assert.deepEqual(await response.json(),{storage,schema:1});
    assert.match(response.headers.get("cache-control"),/no-store/);
    assert.equal(response.headers.get("set-cookie"),null);
  }
  await probe(200);
  assert.equal((await call("/api/native/ready")).status,503);
  assert.equal((await (await call("/api/mode")).json()).available, undefined);
  for (const [email, admin] of [
    ["primaryowner", true],
    ["employee@example.invalid", false],
  ]) {
    const login = await post("/api/login", { email, password });
    assert.equal(login.status, 200, await login.text());
    const cookie = login.headers.get("set-cookie").split(";")[0];
    const get = (path) => call(path, { headers: { cookie } });
    const data = await (await get("/api/data?view=owner")).json();
    assert.equal(data.ownerOnly === true, admin);
    assert.equal(data.tenant.id, admin ? "platform" : id);
    const records = await get("/api/owner/records/staff");
    assert.equal(records.status, admin ? 200 : 403);
    const mixed = await call("/api/native/manifest", {
      headers: { cookie, "X-BM-Client": "native" },
    });
    assert.equal(mixed.status,401);
    const nativeLogin=await call("/api/login",{method:"POST",body:JSON.stringify({email,password}),
      headers:{"content-type":"application/json","X-BM-Client":"native"}});
    assert.equal(nativeLogin.status,admin?403:200);
    if (!admin) {
      const headers={cookie:nativeLogin.headers.get("set-cookie").split(";")[0],"X-BM-Client":"native"};
      const manifest=await call("/api/native/manifest",{headers});
      assert.equal(manifest.status,200);
      const access = await manifest.json();
      assert.equal(access.storage,"sheets");
      assert.equal(access.name,"Native shop");
      assert.equal(access.tenant, id);
      assert.equal(access.actor, "qa");
      assert.equal(access.license, "active");
      assert.ok(/^[0-9a-f]{64}$/.test(access.journalKey));
      assert.match(manifest.headers.get("cache-control"), /no-store/);
      assert.equal((await (await get("/api/native/manifest")).json()).journalKey, undefined);
      assert.ok(access.packages.some(pkg => pkg.id === "retail"));
      for (const pkg of access.packages) {
        for (const [route, hash] of [["packages", pkg.sha256], ["resources", pkg.resourceSha256]]) {
          const file = await call("/api/native/" + route + "/" + pkg.id,{headers});
          assert.equal(file.status, 200);
          const bytes = Buffer.from(await file.arrayBuffer());
          assert.equal(createHash("sha256").update(bytes).digest("hex"), hash);
          if (route === "resources") assert.equal(bytes.toString("ascii", 0, 4), "qres");
        }
      }
      assert.equal((await post("/api/native/setup", {field:"address", action:"skip"}, cookie)).status, 200);
      assert.equal((await (await get("/api/native/manifest")).json()).setup.address, "skip");
      console.log("Compiled native manifest, package hashes, resources and setup passed");
    }
    if (admin) {
      const directory = await records.json();
      assert.equal(directory.total, 2);
      assert.equal(
        directory.rows.filter((row) => row.platform_role === "SUPER_ADMIN")
          .length,
        1,
      );
      assert.ok(!JSON.stringify(directory).includes(hash));
    }
    assert.equal((await post("/api/logout", {}, cookie)).status, 200);
    assert.equal((await get("/api/data")).status, 401);
    assert.equal((await get("/api/native/manifest")).status, 401);
  }
  console.log(
    "Read-only startup, account outage, recovery and isolated sign-ins passed",
  );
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
    assert.deepEqual(
      events.map((e) => e.name),
      ["Public event"],
    );
    assert.deepEqual(events[0].tiers, []);
    assert.match(events[0].slug, /^public-event--[a-f0-9]{12}$/);
  }
  console.log(
    "Durable Object readiness, maintenance and programme isolation passed",
  );
  const eventSlug=(await (await call(programme)).json()).events[0].slug;
  const eventPage=await call("/e/"+eventSlug);
  const html=await eventPage.text();
  assert.equal(eventPage.status,200);
  assert.match(html,/og:title" content="Public event/);
  assert.match(html,/application\/ld\+json/);
  assert.ok(html.includes("https://example.invalid/e/"+eventSlug));
  assert.ok(!html.includes("tm_session"));
  const hidden=await call("/e/absent");
  assert.equal(hidden.headers.get("x-robots-tag"),"noindex");
  assert.ok(!(await hidden.text()).includes("og:title"));
  console.log("Event metadata and unpublished listing privacy passed");
  const worker = await mf.getWorker("lenlu-bm");
  const upgrade = (release) =>
    worker.queue("lenlu-bm-jobs", [
      {
        id: randomUUID(),
        timestamp: new Date(),
        attempts: 1,
        body: { type: "booking-indexes-v1", release },
      },
    ]);
  await upgrade("different-release");
  assert.equal(
    (await other.upgradeBookings("different-release")).reason,
    "release_mismatch",
  );
  assert.equal(await db.collection("maintenance_history").countDocuments(), 0);
  assert.equal(await other.inspectBookingIndexes("different-release"),null);
  const inspect=async()=>JSON.parse(JSON.stringify(await other.inspectBookingIndexes("local-release")));
  assert.deepEqual(await inspect(),{checked:6,missing:6,ownerless:0});
  assert.equal(await db.collection("maintenance_history").countDocuments(),0);
  const result = await upgrade("local-release");
  assert.equal(result.outcome, "ok");
  const upgraded = await db.collection("maintenance_history").findOne({});
  assert.equal(upgraded?.repaired.length, 6);
  assert.equal(
    (await db.collection("bookings").indexes()).filter(
      (i) => i.unique && i.partialFilterExpression,
    ).length,
    2,
  );
  assert.deepEqual(await inspect(),{checked:6,missing:0,ownerless:0});
  await db.collection("tenants").insertOne({id:"awaiting-owner",name:"Pending assignment",status:"active"});
  assert.deepEqual(await inspect(),{checked:6,missing:0,ownerless:1});
  const inspection = await worker.queue("lenlu-bm-jobs", [
    {id:randomUUID(),timestamp:new Date(),attempts:1,
      body:{ type:"booking-indexes-check-v1", release:"local-release" }},
  ]);
  assert.equal(inspection.outcome,"ok");
  assert.equal(await db.collection("maintenance_history").countDocuments(),1);
  await db.collection("tenants").deleteOne({id:"awaiting-owner"});
  console.log("Private, release-bound index upgrade and read-only inspection passed");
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
  if(checkMail){
    const email="employee@example.invalid", newPassword=randomUUID();
    const nativePost=(path,body)=>call("/api/"+path,{method:"POST",headers:{
      "content-type":"application/json","X-BM-Client":"native"
    },body:JSON.stringify(body)});
    const recovery=await nativePost("native/auth/forgot",{email});
    assert.equal(recovery.status,200,await recovery.clone().text());
    assert.deepEqual(await recovery.json(),{ok:true});
    for(let n=0;n<100 && !await control.collection("password_resets").findOne({active:true});n++)
      await new Promise(resolve=>setTimeout(resolve,50));
    assert.equal(inbox.length,1);
    const [msg]=inbox;
    assert.equal(msg.to.length,1);
    assert.equal(msg.to[0].toLowerCase(),email);
    assert.equal(msg.subject,"Reset your Lenlu BM workspace password");
    const code=msg.text.match(/One-time code: ([0-9]{8})/)?.[1];
    assert.ok(code && msg.html.includes(code));
    const payload={email,code,password:newPassword};
    const changed=await nativePost("native/auth/reset",payload);
    assert.equal(changed.status,200,await changed.text());
    assert.equal((await nativePost("native/auth/reset",payload)).status,400);
    assert.equal((await nativePost("login",{email,password})).status,401);
    assert.equal((await nativePost("login",{email,password:newPassword})).status,200);
    assert.equal((await post("/api/login",{email,password})).status,200);
    assert.equal(inbox.length,1);
    console.log("BM and OGD compiled Workers passed private email, reset, replay and separate website sign-in");
  }
} finally {
  await mf.dispose();
  await control.dropDatabase();
  await db.dropDatabase();
  await client.close();
}
