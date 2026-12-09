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
const { seed } = await import("../server/seed"),
  { query, transaction } = await import("../server/db"),
  { bookingRoutes, bookingWebhook, seedProgramme } = await import(
    "../server/bookings"
  ),
  { studioRoutes } = await import("../server/studio");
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
  app.use(express.json());
  app.use("/p", bookingRoutes());
  app.use(
    "/studio",
    (_req, res, next) => {
      Object.assign(res.locals, {
        user: { id: "owner", role: "owner" },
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
  };
  assert.equal((await call("/p/bookings", payload)).status, 401);
  assert.equal((await call("/p/bookings", payload, attendee)).status, 400);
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
        currency: "usd",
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
  assert.equal(paid.passes.length, 2);
  assert.notEqual(paid.passes[0].token, paid.passes[1].token);
  assert.ok(paid.receipt);
  assert.equal(
    (
      await transaction("maple", (q) =>
        q("select * from sales where id=$1", [id]),
      )
    ).length,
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
    currency: "USD",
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
