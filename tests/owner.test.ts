import test from "node:test";
import { randomUUID, randomBytes } from "node:crypto";
import { once } from "node:events";
import assert from "node:assert/strict";
test("owner console, enforced quotas, support, revocation, suspension and recovery codes", async (t) => {
  const password = randomBytes(24).toString("hex");
  const email = "primary@example.invalid";
  Object.assign(process.env, {
    NODE_ENV: "test",
    DEMO_MODE: "false",
    ADMIN_EMAIL: email,
    ADMIN_PASSWORD: password,
    QR_SECRET: randomBytes(32).toString("hex"),
  });
  delete process.env.SETUP_TOKEN;
  const { app } = await import("../server/index");
  const { db, client } = (await import("../server/db")).connection();
  const { otp } = await import("../server/security");
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.close();
    await db.dropDatabase();
    await client.close();
  });
  const base = "http://127.0.0.1:" + (server.address() as any).port + "/api/";
  async function call(
    path: string,
    body?: object,
    cookie = "",
    origin = "same-origin",
  ) {
    return fetch(base + path, {
      method: body ? "POST" : "GET",
      body: body && JSON.stringify(body),
      headers: {
        "content-type": "application/json",
        cookie,
        "sec-fetch-site": origin,
      },
    });
  }
  const login = async (email: string, code = "") => {
    const res = await call("login", { email, password, code });
    assert.equal(res.status, 200);
    return res.headers.get("set-cookie")!.split(";")[0];
  };
  const admin = await login(email);
  const request={type:"quote",email:"request@example.invalid",business:"Garden",notes:"",services:["events"],
    counts:{staff:1,branches:0,events:1,tickets:3,products:0,invoices:0},period:"monthly",price:0};
  assert.equal((await call("contact",{...request,services:[]})).status,400);
  assert.equal((await call("contact",{...request,counts:{...request.counts,staff:-1}})).status,400);
  assert.equal((await call("contact",request)).status,200);
  const lead=await db.collection("notifications").findOne({email:request.email});
  assert.match(lead!.message,/Individual quote needed/);
  assert.equal(lead!.price,undefined);
  const agency = (path: string, body?: object) => call(path, body, admin);
  assert.equal((await call("data?view=owner")).status, 401);
  const consoleSession = await (await agency("data?view=owner")).json();
  assert.equal(consoleSession.ownerOnly, true);
  assert.equal(consoleSession.user.id, "owner");
  assert.equal(consoleSession.products, undefined);
  assert.equal(consoleSession.sales, undefined);
  assert.ok(Array.isArray((await (await agency("data")).json()).products));
  const secret = "sk_test_" + randomUUID();
  assert.equal(
    (
      await agency("owner/gateways", {
        id: "maple",
        password,
        keys: { STRIPE_KEY: secret },
      })
    ).status,
    200,
  );
  assert.equal(
    (await db.collection("integrations").findOne({}))?.encrypted.includes(
      secret,
    ),
    false,
  );
  assert.equal(
    (await (await agency("owner/overview")).text()).includes(secret),
    false,
  );
  const shop = "owner@example.invalid";
  assert.equal((await call("owner/overview")).status, 401);
  assert.equal(
    (
      await agency("agency", {
        create: true,
        name: "Counter",
        slug: "counter",
        owner: "Cashier",
        email: shop,
        password,
      })
    ).status,
    200,
  );
  const { tenants } = await (await agency("owner/overview")).json();
  const tenant = tenants.find((v: any) => v.slug === "counter");
  const staff = await login(shop);
  const endpoint="owner/feature-pricing";
  const publicRates=async()=> (await (await call("public/feature-pricing")).json()).published;
  const zeroRate={price:0,included:0};
  const rates={base:10000,discountBps:1250,fees:{events:25000,commerce:0,retail:0},
    units:{staff:zeroRate,branches:zeroRate,events:zeroRate,tickets:{price:50,included:1},products:zeroRate,invoices:zeroRate},
    extras:[]};
  const draft={action:"draft",revision:0,rates};
  assert.equal((await call(endpoint)).status,401);
  assert.equal((await call(endpoint,undefined,staff)).status,403);
  assert.equal((await call(endpoint,draft,staff)).status,403);
  assert.equal((await agency(endpoint,{...draft,rates:{...rates,base:-1}})).status,400);
  assert.equal((await agency(endpoint,{...draft,rates:{...rates,discountBps:10001}})).status,400);
  assert.equal((await agency(endpoint,draft)).status,200);
  assert.equal(await publicRates(),null);
  assert.equal((await agency(endpoint,draft)).status,409);
  const published=await agency(endpoint,{...draft,action:"publish",revision:1});
  assert.equal(published.status,200);
  assert.deepEqual(await publicRates(),{version:2,rates});
  assert.equal((await agency(endpoint,{...draft,revision:2,rates:{...rates,base:77777}})).status,200);
  assert.deepEqual(await publicRates(),{version:2,rates});
  assert.equal((await call("contact",{...request,version:1})).status,409);
  const estimate=await call("contact",{...request,version:2,price:1,total:10});
  assert.equal(estimate.status,200);
  assert.equal((await estimate.json()).estimate.monthly,35100);
  const snapshot=await db.collection("notifications").findOne({"quote.version":2});
  assert.equal(snapshot!.quote.breakdown.total,35100);
  assert.equal((await agency(endpoint,{action:"pause",revision:3})).status,200);
  assert.equal(await publicRates(),null);
  assert.equal((await (await agency(endpoint)).json()).draft.base,77777);
  assert.equal(await db.collection("audit").countDocuments({action:/^pricing\./}),4);
  const directory = await (
    await agency("owner/overview?section=directory")
  ).json();
  assert.equal(directory.counts, undefined);
  assert.deepEqual(
    directory.tenants.find((t: any) => t.id === tenant.id),
    {
      id: tenant.id,
      name: "Counter",
    },
  );
  const store = await (await call("data?view=owner", undefined, staff)).json();
  assert.equal(store.tenant.id, tenant.id);
  assert.equal(store.ownerOnly, undefined);
  assert.ok(Array.isArray(store.products));
  assert.equal(
    (await call("owner/overview?section=directory", undefined, staff)).status,
    403,
  );
  assert.equal((await call("owner/overview", undefined, staff)).status, 403);
  assert.equal((await call("agency", undefined, staff)).status, 403);
  const roster = await (
    await agency("owner/records/staff?search=Counter")
  ).json();
  assert.ok(!roster.fields.includes("password"));
  const customer = {
    action: "create",
    tenant_id: tenant.id,
    name: "Gallery member",
    phone: "9876543201",
    email: "person@example.invalid",
  };
  const customerRoute = "owner/customer";
  assert.equal((await call(customerRoute, customer, staff)).status, 403);
  const created = await agency(customerRoute, customer);
  assert.equal(created.status, 200);
  const { id: customerId } = await created.json();
  const key = { id: customerId, tenant_id: tenant.id };
  const getCustomer = customerRoute + "?" + new URLSearchParams(key);
  assert.equal((await call(getCustomer, undefined, staff)).status, 403);
  assert.equal(
    (await (await agency(getCustomer)).json()).phone,
    "+919876543201",
  );
  assert.equal((await agency(customerRoute, customer)).status, 400);
  const edit = {
    ...key,
    profile_version: 1,
    action: "edit",
    name: "Gallery visitor",
    email: "",
  };
  assert.equal(
    (await agency(customerRoute, { ...edit, wallet: 1 })).status,
    400,
  );
  assert.equal(
    (await agency(customerRoute, { ...edit, tenant_id: "maple" })).status,
    400,
  );
  assert.equal((await agency(customerRoute, edit)).status, 200);
  assert.equal((await agency(customerRoute, edit)).status, 400);
  await db
    .collection("customers")
    .updateOne(key, { $set: { points: 12, wallet: 935 } });
  const listing = async () =>
    (await (await call("data", undefined, staff)).json()).customers.find(
      (row: any) => row.id === customerId,
    );
  assert.equal((await listing()).name, edit.name);
  assert.equal(
    (
      await agency(customerRoute, {
        ...key,
        action: "archive",
        profile_version: 2,
      })
    ).status,
    200,
  );
  assert.equal(await listing(), undefined);
  const records = await (
    await agency("owner/records/customers?search=Gallery")
  ).json();
  assert.ok(!records.fields.includes("phone"));
  assert.ok(records.rows.find((row: any) => row.id === customerId).archived_at);
  assert.equal(
    (
      await agency(customerRoute, {
        ...key,
        action: "restore",
        profile_version: 3,
      })
    ).status,
    200,
  );
  const restored = await listing();
  assert.equal(restored.points, 12);
  assert.equal(restored.wallet, 935);
  assert.equal(
    await db
      .collection("audit")
      .countDocuments({ tenant_id: tenant.id, subject: customerId }),
    4,
  );
  await db
    .collection("customers")
    .updateOne(key, { $unset: { profile_version: 1 } });
  assert.equal(
    (await agency(customerRoute, { ...edit, profile_version: 0 })).status,
    200,
  );
  const plan = {
    name: "Custom",
    monthly: 100,
    annual: 1000,
    trialDays: 7,
    features: tenant.features,
    limits: {
      staff: null,
      branches: 1,
      tickets: null,
      products: null,
      events: 0,
      invoices: null,
    },
  };
  assert.equal((await agency("owner/plan", plan)).status, 200);
  const publicPlans = await (await call("public/plans")).json();
  assert.equal(publicPlans.length, 6);
  assert.deepEqual(
    publicPlans.find((p: any) => p.name === "Custom"),
    plan,
  );
  assert.deepEqual(
    publicPlans.find((p: any) => p.name === "Free"),
    { name: "Free" },
  );
  const addon = {
    ...tenant,
    plan: "Growth",
    expires: null,
    google_extras: 2,
    monthly_fee: 120000,
  };
  assert.equal(
    (await call("owner/business", { ...addon, paymentConfirmed: true }, staff))
      .status,
    403,
  );
  assert.equal((await agency("owner/business", addon)).status, 400);
  assert.equal(
    (
      await agency("owner/business", {
        ...addon,
        plan: "Professional",
        paymentConfirmed: true,
      })
    ).status,
    400,
  );
  const previous = (await (await agency("owner/overview")).json()).mrr;
  assert.equal(
    (await agency("owner/business", { ...addon, paymentConfirmed: true }))
      .status,
    200,
  );
  assert.equal(
    (await (await agency("owner/overview")).json()).mrr,
    previous + 220000,
  );
  const negotiated={ ...tenant, plan:"Custom", expires:null, contract:"Garden membership",
    monthly_fee:200000, annual_discount:15, billing_cycle:"yearly" };
  assert.equal((await agency("owner/business",negotiated)).status,200);
  const customerPlan=(await (await call("data",undefined,staff)).json()).tenant;
  assert.equal(customerPlan.contract,"Garden membership");
  assert.equal(customerPlan.annual_discount,15);
  assert.ok(!(await (await call("public/plans")).text()).includes("Garden membership"));
  const update = { ...tenant, plan: "Custom", expires: null, contract:"", annual_discount:0, billing_cycle:"monthly" };
  assert.equal((await agency("owner/business", update)).status, 200);
  const branch = { tenant_id: tenant.id, name: "Branch", address: "India" };
  const attempts = await Promise.all(
    ["North", "East"].map((name) =>
      agency("owner/branch", { ...branch, name }),
    ),
  );
  assert.equal(attempts.filter((r) => r.ok).length, 1);
  assert.equal((await agency("owner/support", { id: tenant.id })).status, 200);
  const support = await (await agency("data?view=owner")).json();
  assert.equal(support.tenant.id, tenant.id);
  assert.equal(support.ownerOnly, undefined);
  assert.equal(support.tenant.monthly_fee,undefined);
  assert.equal((await (await agency("data")).json()).tenant.id, tenant.id);
  assert.equal((await agency("owner/overview")).status, 403);
  assert.equal(
    (await agency("action/event", { tenant: tenant.id })).status,
    403,
  );
  assert.equal((await agency("support/exit", {})).status, 200);
  assert.equal(
    (await agency("owner/business", { ...update, status: "suspended" })).status,
    200,
  );
  assert.equal((await call("data", undefined, staff)).status, 401);
  assert.equal((await call("login", { email: shop, password })).status, 403);
  assert.equal((await agency("owner/business", update)).status, 200);
  assert.ok(await login(shop));
  const enroll = await (
    await agency("security/enroll", { current: password })
  ).json();
  const { codes } = await (
    await agency("security/verify", {
      current: password,
      code: otp(enroll.key).generate(),
    })
  ).json();
  assert.equal(codes.length, 8);
  assert.equal((await agency("data")).status, 401);
  assert.equal((await call("login", { email, password })).status, 401);
  const fresh = await login(email, codes[0]);
  assert.equal(
    (await call("login", { email, password, code: codes[0] })).status,
    401,
  );
  assert.equal(
    (await call("security/revoke", { device: "all" }, fresh)).status,
    200,
  );
  assert.equal((await call("data", undefined, fresh)).status, 401);
  assert.equal(
    (await call("auth/reset", { token: randomUUID(), password })).status,
    400,
  );
});
