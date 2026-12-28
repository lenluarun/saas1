import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHmac } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import type { Server } from "node:http";
const dir = await mkdtemp(join(tmpdir(), "tillmark-portal-"));
process.env.DATA_DIR = dir;
process.env.NODE_ENV = "test";
process.env.DEMO_MODE = "true";
delete process.env.DATABASE_URL;
delete process.env.MONGODB_URI;
const { seed } = await import("../server/seed"),
  { query, transaction } = await import("../server/db"),
  { bookingRoutes, bookingWebhook, seedProgramme } =
    await import("../server/bookings"),
  { studioRoutes } = await import("../server/studio");
const { gatewayWebhook } = await import("../server/gateways");
const { digitalRoutes, expirePaidBills, billMaintenance } = await import("../server/digital");
let server: Server, base: string;
const nativeFetch = globalThis.fetch;
const call = (url: string, body?: unknown, cookie = "") =>
  nativeFetch(base + url, {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
async function identity(role: string) {
  const r = await call("/p/auth", { mode: "demo", role });
  assert.equal(r.status, 200);
  return r.headers.get("set-cookie")!.split(";")[0];
}
before(async () => {
  await seed();
  await seedProgramme();
  const app = express();
  app.post(
    "/stripe",
    express.raw({ type: "application/json" }),
    bookingWebhook,
  );
  app.post(
    "/webhooks/:provider",
    express.raw({ type: "application/json" }),
    gatewayWebhook,
  );
  app.use(express.json());
  app.use("/p", bookingRoutes());
  app.use("/b", digitalRoutes());
  app.use(
    "/studio",
    (_req, res, next) => {
      Object.assign(res.locals, {
        user: { id: "owner", role: "owner", tenant_id:"maple", name:"Test owner" },
        tenant: { id: "maple", features: { events: true } },
      });
      next();
    },
    studioRoutes(),
  );
  app.use(
    (
      e: any,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => res.status(400).json({ error: e.message }),
  );
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", () => resolve());
  });
  base = "http://127.0.0.1:" + (server.address() as any).port;
});
after(async () => {
  const { db, client } = (await import("../server/db")).connection();
  await db.dropDatabase();
  await client.close();
  globalThis.fetch = nativeFetch;
  await new Promise<void>((r) => server.close(() => r()));
  await rm(dir, { recursive: true, force: true });
});
test("verified Stripe payment turns a team reservation into two single-use passes and one invoice", async () => {
  process.env.STRIPE_KEY = "test-fixture";
  process.env.STRIPE_BOOKING_SECRET = "test-booking-signature";
  let checkoutRequest: URLSearchParams | undefined;
  globalThis.fetch = async (url, init) => {
    if (String(url) !== "https://api.stripe.com/v1/checkout/sessions")
      return nativeFetch(url, init);
    checkoutRequest = new URLSearchParams(String(init?.body));
    return Response.json({
      id: "cs_example",
      client_reference_id: id,
      amount_total: 6400,
      currency: "inr",
      url: "https://checkout.stripe.com/test",
    });
  };
  const business = await identity("business"),
    attendee = await identity("attendee"),
    id = randomUUID();
  const payload = {
    id,
    tenant: "maple",
    event: "design-week",
    tier: "General Admission",
    quantity: 2,
    names: ["Holder One", "Holder Two"],
  };
  assert.equal((await call("/p/bookings", payload)).status, 401);
  assert.equal(
    (await call("/p/bookings", { ...payload, names: [] }, attendee)).status,
    400,
  );
  const checkout = await call("/p/bookings", payload, business);
  assert.equal(checkout.status, 200, await checkout.clone().text());
  assert.ok(checkoutRequest);
  const [reservation] = await (
    await call("/p/bookings", undefined, business)
  ).json();
  assert.equal(reservation.state, "reserved");
  assert.equal(reservation.passes.length, 0);
  const event = {
    type: "checkout.session.completed",
    data: {
      object: {
        id: "cs_example",
        client_reference_id: id,
        payment_status: "paid",
        amount_total: 6400,
        currency: "inr",
      },
    },
  };
  const send = async (amount: number) => {
    const raw = JSON.stringify({
        ...event,
        data: { object: { ...event.data.object, amount_total: amount } },
      }),
      ts = String(Math.floor(Date.now() / 1000)),
      sig = createHmac("sha256", process.env.STRIPE_BOOKING_SECRET!)
        .update(ts + ".")
        .update(raw)
        .digest("hex");
    return nativeFetch(base + "/stripe", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "stripe-signature": "t=" + ts + ",v1=" + sig,
      },
      body: raw,
    });
  };
  assert.equal((await send(6399)).status, 409);
  const received = await Promise.all([send(6400), send(6400)]);
  assert.deepEqual(
    received.map((r) => r.status),
    [204, 204],
  );
  const [paid] = await (await call("/p/bookings", undefined, business)).json();
  assert.deepEqual(
    paid.passes.map((p: any) => p.holder),
    ["Holder One", "Holder Two"],
  );
  assert.equal(paid.passes.length, 2);
  assert.notEqual(paid.passes[0].token, paid.passes[1].token);
  assert.ok(paid.receipt);
  assert.equal(
    (await transaction("maple", (q) => q.find("sales", { id: id }))).length,
    1,
  );
  assert.deepEqual(
    await (await call("/p/bookings", undefined, attendee)).json(),
    [],
  );
  delete process.env.STRIPE_KEY;
  delete process.env.STRIPE_BOOKING_SECRET;
  globalThis.fetch = nativeFetch;
});
test("demo booking consumes its seat reservation once and protects the buyer wallet", async () => {
  const c = await identity("attendee"),
    other = await identity("business"),
    id = randomUUID();
  const data = { id, event: "ev1", tenant: "maple", tier: "VIP", quantity: 1 };
  assert.equal((await call("/p/bookings", data, c)).status, 200);
  assert.equal((await call("/p/demo-payment", { id }, other)).status, 400);
  assert.equal((await call("/p/demo-payment", { id }, c)).status, 200);
  assert.equal((await call("/p/demo-payment", { id }, c)).status, 200);
  const [b] = await (await call("/p/bookings", undefined, c)).json();
  assert.equal(b.state, "paid");
  assert.equal(b.passes.length, 1);
});
test("bill editing keeps the reference, updates amounts and rejects stale versions", async () => {
  const doc = {
    title: "Invoice",
    customer: "Field Studio",
    address: "",
    date: "2026-01-01",
    due: "2026-01-30",
    currency: "INR",
    template: "Grid",
    items: [{ label: "Venue", quantity: 2, price: 5000, tax: 10 }],
    notes: "",
    payment: "https://example.com/checkout",
  };
  const create = await call("/studio/bills", { version: 0, document: doc }),
    bill = await create.json();
  assert.equal(create.status, 200);
  assert.equal(bill.total, 11000);
  const edit = {
    id: bill.id,
    version: bill.version,
    document: {
      ...doc,
      template: "Ledger",
      items: [{ ...doc.items[0], quantity: 3 }],
    },
  };
  const result = await (await call("/studio/bills", edit)).json();
  assert.equal(result.reference, bill.reference);
  assert.equal(result.total, 16500);
  assert.equal(result.document.payment, doc.payment);
  assert.equal((await call("/studio/bills", edit)).status, 400);
});

test("a business invitation grants one attendee a fresh pass and keeps the company invoice private", async () => {
  const business = await identity("business"),
    attendee = await identity("attendee"),
    third = await identity("attendee"),
    id = randomUUID();
  await call(
    "/p/bookings",
    { id, event: "ev1", tenant: "maple", tier: "VIP", quantity: 1 },
    business,
  );
  await call("/p/demo-payment", { id }, business);
  const [before] = await (
      await call("/p/bookings", undefined, business)
    ).json(),
    old = before.passes[0];
  const { path } = await (
    await call("/p/share", { id, ticket: old.id }, business)
  ).json();
  const token = path.split("/").pop();
  assert.equal((await call("/p/claim", { token }, attendee)).status, 200);
  assert.equal((await call("/p/claim", { token }, third)).status, 400);
  const [wallet] = await (
    await call("/p/bookings", undefined, attendee)
  ).json();
  assert.equal(wallet.receipt, null);
  assert.equal(wallet.passes.length, 1);
  assert.notEqual(wallet.passes[0].token, old.token);
  const [team] = await (await call("/p/bookings", undefined, business)).json();
  assert.equal(team.passes[0].assigned, true);
  assert.equal(team.passes[0].token, undefined);
});
test("scheduled reconciliation recovers an interrupted checkout without creating another link",async()=>{
  process.env.RAZORPAY_KEY="test";
  process.env.RAZORPAY_SECRET="test";
  const b=await (await call("/studio/bills",{version:0,document:{
    title:"Invoice",customer:"Recovery",address:"",date:"2026-01-01",due:"2026-02-14",
    currency:"INR",template:"Grid",items:[{label:"Delivery",quantity:1,price:7400,tax:0}],
    notes:"",payment:"",
  }})).json();
  let remote:any,creates=0,connected=false;
  globalThis.fetch=async(url,init)=>{
    if(!String(url).startsWith("https://api.razorpay.com/"))return nativeFetch(url,init);
    if(init?.method==="POST"){
      creates++;
      remote={...JSON.parse(String(init.body)),id:"plink_interrupted",short_url:"https://rzp.io/recovery",status:"paid",amount_paid:7400};
    }
    if(!connected)throw Error("Connection interrupted");
    return Response.json(String(url).includes("?")?{payment_links:[remote]}:remote);
  };
  try{
    assert.equal((await call("/b/"+b.token+"/pay",{})).status,400);
    const [waiting]=await query.find("bills",{id:b.id});
    assert.ok(waiting.gateway_pending);
    assert.equal(waiting.paid_at,null);
    await query.change("bills",{id:b.id},{$set:{gateway_pending:new Date(Date.now()-60000)}});
    connected=true;
    await billMaintenance();
    const [recovered]=await query.find("bills",{id:b.id});
    assert.equal(recovered.gateway_id,remote.id);
    assert.equal(recovered.gateway_pending,undefined);
    assert.ok(recovered.paid_at);
    assert.equal(creates,1);
  }finally{
    globalThis.fetch=nativeFetch;
    delete process.env.RAZORPAY_KEY;
    delete process.env.RAZORPAY_SECRET;
  }
});

test("digital bill verifies the amount, reuses checkout, and expires 60 days after payment", async () => {
  process.env.RAZORPAY_KEY = "test";
  process.env.RAZORPAY_SECRET = "test";
  const doc = {
    title: "Invoice",
    customer: "Buyer",
    address: "",
    date: "2026-12-09",
    due: "2026-12-15",
    currency: "INR",
    template: "Grid",
    items: [{ label: "Admission", quantity: 1, price: 11200, tax: 0 }],
    notes: "",
    payment: "",
  };
  const bill = await (
    await call("/studio/bills", { version: 0, document: doc })
  ).json();
  let creates = 0,
    remote: any = {};
  globalThis.fetch = async (url, init) => {
    if (!String(url).startsWith("https://api.razorpay.com/"))
      return nativeFetch(url, init);
    if (init?.method === "POST") {
      creates++;
      remote = {
        ...JSON.parse(String(init.body)),
        id: "plink_test",
        short_url: "https://rzp.io/test",
        status: "created",
      };
    }
    return Response.json(remote);
  };
  try {
    const path = "/b/" + bill.token;
    delete process.env.RAZORPAY_SECRET;
    assert.equal((await (await call(path)).json()).canPay, false);
    process.env.RAZORPAY_SECRET = "test";
    assert.equal((await (await call(path)).json()).canPay, true);
    for (let i = 0; i < 2; i++)
      assert.equal(
        (await (await call(path + "/pay", {})).json()).url,
        "https://rzp.io/test",
      );
    assert.equal(creates, 1);
    assert.equal(
      (await call("/studio/bills", { id: bill.id, version: 1, document: doc }))
        .status,
      400,
    );
    assert.equal((await call("/studio/receipts", { id:randomUUID(), bill:bill.id, version:1,
      date:"2026-12-09", amount:1200, method:"Cash", ref:"", note:"" })).status,400);
    remote.status = "paid";
    remote.amount_paid = 11199;
    assert.equal((await (await call(path)).json()).paid_at, null);
    remote.amount_paid = 11200;
    const paid = await (await call(path)).json();
    assert.ok(paid.paid_at);
    assert.equal(paid.canPay, false);
    assert.equal((await call(path + "/pay", {})).status, 400);
    await query.change(
      "bills",
      { id: bill.id },
      { $set: { paid_at: new Date(Date.now() - 59 * 86400000) } },
    );
    await expirePaidBills();
    assert.equal((await call(path)).status, 200);
    await query.change(
      "bills",
      { id: bill.id },
      { $set: { paid_at: new Date(Date.now() - 60 * 86400000) } },
    );
    await expirePaidBills();
    assert.equal((await call(path)).status, 410);
    assert.equal((await query.find("bills", { id: bill.id })).length, 0);
  } finally {
    globalThis.fetch = nativeFetch;
    delete process.env.RAZORPAY_KEY;
    delete process.env.RAZORPAY_SECRET;
  }
});

test("poster validator rejects disguised uploads and writes a new object", async () => {
  const { storePoster } = await import("../server/studio");
  await assert.rejects(
    storePoster(
      "data:image/png;base64," +
        Buffer.from("<html>not an image</html>").toString("base64"),
    ),
    /valid/,
  );
  const bytes = await (
    await import("node:fs/promises")
  ).readFile("public/icon-192.png");
  const path = await storePoster(
    "data:image/png;base64," + bytes.toString("base64"),
    {
      async put(key, body) {
        assert.ok(key.endsWith(".png"));
        assert.deepEqual(body, bytes);
      },
    },
  );
  assert.match(path, /^\/media\/.+\.png$/);
});

test("public form validates every pass, keeps answers out of wallets and replaces them on transfer", async () => {
  const event = randomUUID(),
    business = await identity("business"),
    attendee = await identity("attendee");
  const questions = [{ label: "Department", type: "text", required: true }];
  await transaction("maple", async (q) => {
    await q.insert("events", {
      id: event,
      name: "Expo",
      venue: "Hall",
      starts_at: new Date(),
      ends_at: new Date(Date.now() + 600000),
      tiers: [{ name: "Free", price: 0, group: 1, capacity: 3 }],
      questions,
    });
    await q.publish({ id: event, published: true });
  });
  const listing = (await (await call("/p/programme")).json()).events.find(
    (e: any) => e.id === event,
  );
  assert.deepEqual(listing.questions, questions);
  const body = {
    id: randomUUID(),
    event,
    tenant: "maple",
    tier: "Free",
    quantity: 2,
    names: ["Pat", "Kim"],
  };
  assert.equal((await call("/p/bookings", body, business)).status, 400);
  const answers = [["Design"], ["Sales"]];
  assert.equal(
    (await call("/p/bookings", { ...body, answers }, business)).status,
    200,
  );
  assert.equal(
    (
      await call(
        "/p/bookings",
        { ...body, answers: answers.slice().reverse() },
        business,
      )
    ).status,
    400,
  );
  const [order] = await (await call("/p/bookings", undefined, business)).json();
  assert.equal(order.answers, undefined);
  const read = async (id: string) =>
    (await transaction("maple", (q) => q.ticket({ id })))[0].answers;
  for (const [i, p] of order.passes.entries()) {
    assert.equal(p.answers, undefined);
    assert.deepEqual(await read(p.id), answers[i]);
  }
  const ticket = order.passes[0].id;
  const invite = await (
    await call("/p/share", { id: body.id, ticket }, business)
  ).json();
  const token = invite.path.split("/").pop();
  assert.deepEqual(
    await (await call("/p/claim-form", { token }, attendee)).json(),
    { questions },
  );
  assert.equal((await call("/p/claim", { token }, attendee)).status, 400);
  assert.equal(
    (await call("/p/claim", { token, answers: ["Events"] }, attendee)).status,
    200,
  );
  assert.deepEqual(await read(ticket), ["Events"]);
});

test("Razorpay orders require a signed full payment for the assigned link and record a single reference", async () => {
  const id = randomUUID(),
    secret = randomUUID(),
    tenant_id = "maple";
  process.env.RAZORPAY_WEBHOOK_SECRET = secret;
  try {
    const [order] = await query.find("orders", { tenant_id });
    await query.insert("gateway_sessions", {
      id,
      tenant_id,
      order_id: order.id,
      provider: "Razorpay",
      external_id: "plink_local",
      actor: "test",
      bill: {
        currency: "INR",
        subtotal: 10501,
        total: 10501,
        tax: 0,
        discount: 0,
        items: [],
      },
    });
    const webhook = async (
      changes: object = {},
      event = "payment_link.paid",
      key: string = secret,
    ) => {
      const entity = {
        id: "plink_local",
        reference_id: id,
        status: "paid",
        currency: "INR",
        amount: 10501,
        amount_paid: 10501,
        ...changes,
      };
      const body = JSON.stringify({
        event,
        payload: { payment_link: { entity } },
      });
      const response = await nativeFetch(base + "/webhooks/razorpay", {
        method: "POST",
        body,
        headers: {
          "Content-Type": "application/json",
          "x-razorpay-signature": createHmac("sha256", key)
            .update(body)
            .digest("hex"),
        },
      });
      return response.status;
    };
    assert.equal(await webhook({}, undefined, "invalid"), 401);
    assert.equal(await webhook({}, "payment.failed"), 204);
    for (const wrong of [
      { status: "created" },
      { status: "failed" },
      { amount: 10500 },
      { amount_paid: 10500 },
      { currency: "USD" },
      { id: "plink_other" },
    ])
      assert.equal(await webhook(wrong), 409);
    assert.equal(
      (await query.find("gateway_sessions", { id }))[0].state,
      "pending",
    );
    assert.equal(
      (await query.find("payments", { tenant_id, sale_id: id })).length,
      0,
    );
    assert.deepEqual(await Promise.all([webhook(), webhook()]), [204, 204]);
    assert.equal(
      (await query.find("gateway_sessions", { id }))[0].state,
      "paid",
    );
    const payments = await query.find("payments", { tenant_id, sale_id: id });
    assert.equal(payments.length, 1);
    assert.equal(payments[0].ref, "plink_local");
    assert.equal(payments[0].amount, 10501);
  } finally {
    delete process.env.RAZORPAY_WEBHOOK_SECRET;
  }
});

test("a missing Stripe response reuses the same request and reconciles a missed webhook only for the exact amount", async (t) => {
  process.env.STRIPE_KEY = "test-fixture";
  process.env.STRIPE_BOOKING_SECRET = "test-booking-signature";
  t.after(() => {
    globalThis.fetch = nativeFetch;
    delete process.env.STRIPE_KEY;
    delete process.env.STRIPE_BOOKING_SECRET;
  });
  const customer = await identity("attendee"),
    other = await identity("attendee"),
    id = randomUUID();
  const body = {
    id,
    tenant: "maple",
    event: "after-hours",
    tier: "General Admission",
    quantity: 1,
  };
  const requests: string[] = [];
  let match = false;
  globalThis.fetch = async (url, init) => {
    if (String(url) === "https://api.stripe.com/v1/checkout/sessions") {
      assert.equal(new Headers(init?.headers).get("Idempotency-Key"), id);
      requests.push(String(init?.body));
      if (requests.length === 1) throw Error("lost checkout response");
      return Response.json({
        id: "cs_recovered",
        client_reference_id: id,
        amount_total: 2400,
        currency: "inr",
        url: "https://checkout.stripe.com/recovered",
      });
    }
    if (
      String(url) === "https://api.stripe.com/v1/checkout/sessions/cs_recovered"
    )
      return Response.json({
        id: "cs_recovered",
        client_reference_id: id,
        status: "complete",
        payment_status: "paid",
        amount_total: match ? 2400 : 1,
        currency: "inr",
      });
    return nativeFetch(url, init);
  };
  assert.equal((await call("/p/bookings", body, customer)).status, 400);
  assert.equal((await call("/p/reconcile", { id }, other)).status, 400);
  assert.equal((await call("/p/reconcile", { id }, customer)).status, 200);
  assert.equal(requests.length, 2);
  assert.equal(requests[0], requests[1]);
  assert.equal((await call("/p/reconcile", { id }, customer)).status, 400);
  assert.equal((await query.find("sales", { id })).length, 0);
  match = true;
  const checks = await Promise.all([
    call("/p/reconcile", { id }, customer),
    call("/p/reconcile", { id }, customer),
  ]);
  assert.deepEqual(
    checks.map((r) => r.status),
    [200, 200],
  );
  assert.equal((await query.find("sales", { id })).length, 1);
  assert.equal((await query.find("tickets", { bookingId: id })).length, 1);
});

test("ambiguous checkout holds stay reserved, mismatches never redirect, stale account tabs and old retries fail safely", async (t) => {
  process.env.STRIPE_KEY = "test-fixture";
  process.env.STRIPE_BOOKING_SECRET = "test-booking-signature";
  t.after(() => {
    globalThis.fetch = nativeFetch;
    delete process.env.STRIPE_KEY;
    delete process.env.STRIPE_BOOKING_SECRET;
  });
  const customer = await identity("attendee");
  const body = {
    id: randomUUID(),
    tenant: "maple",
    event: "after-hours",
    tier: "General Admission",
    quantity: 1,
  };
  assert.equal(
    (await call("/p/bookings?account=" + randomUUID(), undefined, customer))
      .status,
    401,
  );
  assert.equal(
    (await call("/p/bookings", { ...body, account: randomUUID() }, customer))
      .status,
    401,
  );
  assert.equal((await query.find("bookings", { id: body.id })).length, 0);
  let attempts = 0;
  globalThis.fetch = async (url, init) => {
    if (String(url) !== "https://api.stripe.com/v1/checkout/sessions")
      return nativeFetch(url, init);
    ++attempts;
    assert.equal(new Headers(init?.headers).get("Idempotency-Key"), body.id);
    if (attempts === 1)
      return Response.json(
        { error: { type: "idempotency_error" } },
        { status: 400 },
      );
    if (attempts === 2)
      return Response.json({
        id: "cs_partial",
        url: "https://checkout.stripe.com/partial",
      });
    return Response.json({
      id: "cs_unrelated",
      client_reference_id: randomUUID(),
      url: "https://checkout.stripe.com/unrelated",
    });
  };
  for (let i = 0; i < 3; i++) {
    assert.equal((await call("/p/bookings", body, customer)).status, 400);
    const [b] = await query.find("bookings", { id: body.id });
    assert.equal(b.state, "reserved");
    assert.equal(b.checkout_url, undefined);
  }
  await query.change(
    "bookings",
    { id: body.id },
    { $set: { created_at: new Date(Date.now() - 25 * 3600000) } },
  );
  const stale = await call("/p/reconcile", { id: body.id }, customer);
  assert.equal(stale.status, 400);
  assert.match((await stale.json()).error, /Do not pay again/);
  assert.equal(attempts, 3);
  assert.equal((await query.find("sales", { id: body.id })).length, 0);
  const recover = {id:body.id,decision:"check",checkout:"cs_archive"};
  let checks = 0;
  globalThis.fetch = async (url, init) => {
    assert.equal(String(url),"https://api.stripe.com/v1/checkout/sessions/cs_archive");
    assert.equal(init?.method || "GET", "GET");
    checks++;
    return Response.json({id:recover.checkout, client_reference_id:checks===1 ? randomUUID() : body.id,
      currency:"inr", amount_total:checks===2 ? 1 : 2400, status:"complete",payment_status:"paid"});
  };
  assert.equal((await call("/studio/review",recover)).status,400);
  assert.equal((await call("/studio/review",recover)).status,400);
  assert.equal((await query.find("sales", { id: body.id })).length, 0);
  assert.equal((await call("/studio/review",recover)).status,200);
  assert.equal((await call("/studio/review",recover)).status,400);
  assert.equal(checks,3);
  assert.equal((await query.find("sales", { id: body.id })).length, 1);
});

test("Stripe order retries bind the checkout to the original order and amount", async (t) => {
  const { orderPayment } = await import("../server/gateways");
  const [owner] = await query.find("staff", {
    tenant_id: "maple",
    agency: true,
  });
  const orders = await query.find("orders", { tenant_id: "maple" });
  const used = await query.find("gateway_sessions", { tenant_id: "maple" });
  const order = orders.find((o) => !used.some((g) => g.order_id === o.id));
  const previousKey = process.env.STRIPE_KEY,
    previousHook = process.env.STRIPE_WEBHOOK_SECRET;
  process.env.STRIPE_KEY = randomUUID();
  process.env.STRIPE_WEBHOOK_SECRET = randomUUID();
  t.after(() => {
    globalThis.fetch = nativeFetch;
    if (previousKey) process.env.STRIPE_KEY = previousKey;
    else delete process.env.STRIPE_KEY;
    if (previousHook) process.env.STRIPE_WEBHOOK_SECRET = previousHook;
    else delete process.env.STRIPE_WEBHOOK_SECRET;
  });
  const refs: string[] = [];
  globalThis.fetch = async (url, init) => {
    assert.equal(String(url), "https://api.stripe.com/v1/checkout/sessions");
    const form = new URLSearchParams(String(init?.body));
    const ref = form.get("client_reference_id")!;
    refs.push(ref);
    assert.equal(new Headers(init?.headers).get("Idempotency-Key"), ref);
    return Response.json({
      id: "cs_order",
      client_reference_id: ref,
      status: "open",
      currency: "inr",
      amount_total:
        refs.length === 1
          ? 0
          : Number(form.get("line_items[0][price_data][unit_amount]")),
      url: "https://checkout.stripe.com/order",
    });
  };
  await assert.rejects(
    orderPayment(owner, order.id, "Stripe"),
    /could not be verified/,
  );
  const retry = await orderPayment(owner, order.id, "Stripe");
  assert.equal(retry.url, "https://checkout.stripe.com/order");
  assert.deepEqual(await orderPayment(owner, order.id, "Stripe"), retry);
  assert.equal(refs.length, 2);
  assert.equal(refs[0], refs[1]);
});
