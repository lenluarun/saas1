import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { Tenant, User } from "../shared/model";
import { calculate } from "../shared/model";
const dir = await mkdtemp(join(tmpdir(), "tillmark-test-"));
process.env.DATA_DIR = dir;
delete process.env.DATABASE_URL;
delete process.env.MONGODB_URI;
process.env.DEMO_MODE = "true";
process.env.NODE_ENV = "test";
const { query, transaction } = await import("../server/db");
const { seed, createTenant } = await import("../server/seed");
const { perform, snapshot } = await import("../server/operations");
const { seal, open } = await import("../server/crypto");
let tenant: Tenant, owner: User;
const run = (
  kind: string,
  input: any,
  op = randomUUID(),
  user = owner,
  t = tenant,
) => perform(user, t, kind, input, op);
before(async () => {
  await seed();
  [tenant] = await query.find("tenants");
  [owner] = await query.find("staff", { agency: true });
});
after(async () => {
  const { db, client } = (await import("../server/db")).connection();
  await db.dropDatabase();
  await client.close();
  await rm(dir, { recursive: true, force: true });
});
test("database scopes isolate identical product keys and reject foreign-tenant writes", async () => {
  await transaction(null, (q) =>
    createTenant(
      q,
      "other",
      "Other shop",
      "other-shop",
      "Jo",
      "jo@example.com",
      "twelve-character-secret",
    ),
  );
  await transaction("other", async (q) => {
    assert.deepEqual(await q.find("products"), []);
    await q.insert("products", {
      tenant_id: "other",
      id: "p0",
      name: "Other coffee",
      sku: "MM-1001",
      barcode: "0000000000000",
      symbology: "ean13",
      category: "Pantry",
      price: 900,
      stock: 20,
      reorder: 5,
    });
  });
  assert.equal(
    (await transaction("maple", (q) => q.find("products", { id: "p0" })))[0]
      .name,
    "House Blend Coffee",
  );
  await assert.rejects(
    transaction("other", (q) =>
      q.insert("holds", {
        tenant_id: "maple",
        id: "x",
        name: "bad",
        items: [],
      }),
    ),
    /Tenant scope/,
  );
  const [other] = await query.find("tenants", { id: "other" });
  const [staff] = await query.find("staff", { tenant_id: "other" });
  assert.equal((await snapshot(staff, other)).sales.length, 0);
});
test("pricing applies BOGO, bundle and coupon before tax", async () => {
  const p = await query.find("products", { tenant_id: "maple" });
  const bill = calculate(
    p,
    [
      { product_id: "p9", qty: 2 },
      { product_id: "p3", qty: 3 },
    ],
    "WELCOME10",
    { WELCOME10: 10 },
  );
  assert.equal(bill.subtotal, 2835);
  assert.equal(bill.discount, 1143);
  assert.equal(bill.tax, 58);
  assert.equal(bill.total, 1750);
  assert.throws(
    () => calculate(p, [{ product_id: "p0", qty: 0.5 }]),
    /quantity/,
  );
});
test("split sale commits once, rejects overselling, refunds stock and credit once", async () => {
  const products = await transaction("maple", (q) => q.find("products")),
    p = products.find((x) => x.id === "p0");
  const bill = calculate(products, [{ product_id: p.id, qty: 1 }]);
  const input = {
    items: [{ product_id: p.id, qty: 1 }],
    customer_id: "c1",
    payments: [
      { method: "Cash", amount: bill.total - 100 },
      { method: "Store credit", amount: 100 },
    ],
  };
  const op = randomUUID(),
    [a, b] = await Promise.all([
      run("sale", input, op),
      run("sale", input, op),
    ]);
  assert.equal(a.id, b.id);
  assert.equal(open(a.token, "receipt").id, a.id);
  const stock = async () =>
    (await transaction("maple", (q) => q.find("products", { id: "p0" })))[0]
      .stock;
  assert.equal(await stock(), p.stock - 1);
  await assert.rejects(
    run("sale", {
      ...input,
      items: [{ product_id: p.id, qty: 1000 }],
      payments: [
        {
          method: "Cash",
          amount: calculate(products, [{ product_id: p.id, qty: 1000 }]).total,
        },
      ],
    }),
    /Insufficient stock/,
  );
  await run("refund", { id: a.id });
  assert.equal(await stock(), p.stock);
  await assert.rejects(run("refund", { id: a.id }), /unavailable/);
});
test("single-use gate tickets give one admission across concurrent scans", async () => {
  const issued = await run("issue", {
    event_id: "ev1",
    tier: "VIP",
    delivery: "Download",
  });
  const data = { event_id: "ev1", gate: "East", token: issued.token };
  const both = await Promise.all([run("checkin", data), run("checkin", data)]);
  assert.deepEqual(both.map((x) => x.status).sort(), ["duplicate", "valid"]);
  assert.equal(both.find((x) => x.status === "duplicate").gate, "East");
  assert.equal(
    (await run("checkin", { ...data, token: "bad" })).status,
    "invalid",
  );
  assert.equal(
    (
      await run("checkin", {
        ...data,
        token: seal({
          t: "other",
          p: "entry",
          id: "x",
          exp: Date.now() + 10000,
        }),
      })
    ).status,
    "invalid",
  );
  assert.throws(() => open(issued.token, "receipt"), /Invalid/);
  assert.throws(
    () => open(seal({ t: "maple", p: "entry", id: "x", exp: 1 }), "entry"),
    /expired/,
  );
});
test("packing rejects wrong or excess items and emits one dispatch event", async () => {
  await assert.rejects(
    run("pack", { tracking: "TM100000", code: "MM-1003" }),
    /Wrong item/,
  );
  await run("pack", { tracking: "TM100000", code: "MM-1001" });
  await assert.rejects(
    run("pack", { tracking: "TM100000", code: "MM-1001" }),
    /already verified/,
  );
  await run("pack", { tracking: "TM100000", code: "MM-1009" });
  assert.equal(
    (await run("pack", { tracking: "TM100000", code: "MM-1009" })).done,
    true,
  );
  assert.equal((await query.find("outbox", { kind: "Dispatch" })).length, 1);
});
test("roles and plan flags restrict operations on the server", async () => {
  await assert.rejects(
    run("issue", { event_id: "ev1", tier: "VIP" }, randomUUID(), {
      ...owner,
      role: "gate",
    }),
    /Permission denied/,
  );
  await assert.rejects(
    run("sale", {}, randomUUID(), owner, {
      ...tenant,
      features: { ...tenant.features, retail: false },
    }),
    /Feature disabled/,
  );
  const narrow = await snapshot(
    { ...owner, role: "gate", agency: false },
    tenant,
  );
  assert.equal(
    narrow.products.length +
      narrow.customers.length +
      narrow.sales.length +
      narrow.orders.length,
    0,
  );
  assert.equal(narrow.events.length, 1);
});

test("stock consumes the earliest available batch and restores its origin on refund", async () => {
  await run("receive", {
    product_id: "p0",
    batch: "TEST-FEFO",
    expiry: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
    quantity: 3,
  });
  const [p] = await transaction("maple", (q) =>
    q.find("products", { id: "p0" }),
  );
  const bill = calculate([p], [{ product_id: p.id, qty: 2 }]);
  const s = await run("sale", {
    items: [{ product_id: p.id, qty: 2 }],
    payments: [{ method: "Cash", amount: bill.total }],
  });
  const lot = async () =>
    (
      await transaction("maple", (q) => q.find("lots", { batch: "TEST-FEFO" }))
    )[0].quantity;
  assert.equal(Number(await lot()), 1);
  await run("refund", { id: s.id });
  assert.equal(Number(await lot()), 3);
});
test("paid ticket is in event revenue and its catalog item is hidden from retail", async () => {
  const s = await run("issue", {
    event_id: "ev1",
    tier: "VIP",
    delivery: "Download",
    payment: "Card",
  });
  const claims = open(s.token, "entry");
  const [sale] = await transaction("maple", (q) =>
    q.find("sales", { id: claims.id }),
  );
  assert.equal(sale.channel, "Events");
  assert.equal(sale.total, 4000);
  assert.equal(sale.seller.name, tenant.name);
  const state = await snapshot(owner, tenant);
  assert.ok(!state.products.some((p) => p.catalog_kind === "ticket"));
});
test("simultaneous issuance respects remaining group capacity", async () => {
  const start = new Date(Date.now() - 86400000).toISOString(),
    end = new Date(Date.now() + 86400000).toISOString();
  await run("event", {
    name: "Test capacity",
    venue: "Gate A",
    starts_at: start,
    ends_at: end,
    tiers: [{ name: "Group", group: 4, capacity: 4, price: 0 }],
  });
  const [ev] = await transaction("maple", (q) =>
    q.find("events", { name: "Test capacity" }),
  );
  const results = await Promise.allSettled([
    run("issue", { event_id: ev.id, tier: "Group" }),
    run("issue", { event_id: ev.id, tier: "Group" }),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.match(
    String(
      (results.find((r) => r.status === "rejected") as PromiseRejectedResult)
        .reason,
    ),
    /capacity/,
  );
});
test("inventory import uses rupees and rolls back the entire batch on duplicate codes", async () => {
  const row = {
    name: "Import test",
    sku: "IMPORT-A",
    barcode: "IMPORT-CODE",
    price: 81.5,
    stock: 7,
    tax: 5,
  };
  await assert.rejects(
    run("importProducts", { rows: [row, { ...row, sku: "IMPORT-B" }] }),
  );
  assert.equal((await query.find("products", { sku: "IMPORT-A" })).length, 0);
  const id = randomUUID();
  await run("importProducts", { rows: [row] }, id);
  await run("importProducts", { rows: [row] }, id);
  const [product] = await query.productBalance("IMPORT-A");
  assert.deepEqual(
    [product.price, product.tax, product.stock, Number(product.quantity)],
    [8150, 500, 7, 7],
  );
  await assert.rejects(
    run("importProducts", { rows: [row] }, randomUUID(), {
      ...owner,
      role: "cashier",
    }),
  );
});

test("custom fields, gate preview, deletion, restoration and retail isolation", async () => {
  const { scanTicket } = await import("../server/tickets");
  const retail = async () => (await snapshot(owner, tenant)).products;
  const before = await retail();
  const event = {
    name: "Conference",
    venue: "Hall",
    starts_at: new Date(Date.now() - 60000).toISOString(),
    ends_at: new Date(Date.now() + 3600000).toISOString(),
    tiers: [{ name: "Entry", price: 1500, capacity: 3, group: 1 }],
    questions: [
      { type: "select", label: "Session", required: true, options: ["A", "B"] },
      { type: "email", label: "Email", required: false },
    ],
  };
  await assert.rejects(
    run("event", {
      ...event,
      questions: [event.questions[0], event.questions[0]],
    }),
  );
  const { id } = await run("event", { ...event, publish: true });
  assert.ok(
    (await query.programme()).some(
      (e) => e.id === id && e.category === "Events" && e.cover === "hall",
    ),
  );
  const issue = { event_id: id, tier: "Entry", holder: "Pat", payment: "Cash" };
  for (const answers of [[], ["C"], ["B", "bad"], ["A", "", "extra"]])
    await assert.rejects(run("issue", { ...issue, answers }));
  const pass = await run("issue", {
    ...issue,
    answers: ["A", "pat@example.invalid"],
  });
  const verify = (assigned?: string) =>
    transaction(tenant.id, (q) =>
      scanTicket(
        q,
        tenant.id,
        assigned,
        { event_id: id, token: pass.token },
        false,
      ),
    );
  assert.deepEqual(await verify("other"), { status: "invalid" });
  const review = await verify(id);
  assert.equal(review.status, "review");
  assert.ok("answers" in review);
  assert.equal(review.holder, "Pat");
  assert.equal(review.number, pass.number);
  assert.deepEqual(review.answers, [
    { label: "Session", value: "A" },
    { label: "Email", value: "pat@example.invalid" },
  ]);
  assert.equal((await verify()).status, "review");
  await assert.rejects(
    run("deleteEvent", { event_id: id }, randomUUID(), {
      ...owner,
      role: "gate",
    }),
    /Permission/,
  );
  await run("deleteEvent", { event_id: id });
  await assert.rejects(run("issue", { ...issue, answers: ["B"] }));
  await assert.rejects(
    transaction(tenant.id, (q) => q.publish({ id, published: true })),
  );
  assert.ok(!(await query.programme()).some((e) => e.id === id));
  assert.equal(
    (await run("checkin", { event_id: id, token: pass.token, gate: "A" }))
      .status,
    "valid",
  );
  assert.equal((await verify()).status, "duplicate");
  await run("restoreEvent", { event_id: id });
  const restored = (await transaction(tenant.id, (q) => q.listings())).find(
    (e) => e.id === id,
  );
  assert.equal(restored.published, false);
  assert.deepEqual(await retail(), before);
});

test("partial returns conserve original paise, stock, customer balances and one linked replacement sale", async () => {
  const { quoteReturn, remaining, netTotal, netPayments } =
    await import("../shared/returns");
  const product_id = "return-coffee";
  const scoped = (table: string, filter: any) =>
    transaction(tenant.id, (q) => q.find(table, filter));
  const customer = async () => (await scoped("customers", { id: "c1" }))[0];
  const before = await customer();
  const [p] = await transaction(tenant.id, (q) =>
    q.insert("products", {
      id: product_id,
      price: 1001,
      stock: 0,
      name: "Return example",
      sku: product_id,
      barcode: product_id,
      unit: "ea",
      tax: 1800,
      promo: { type: "bogo" },
    }),
  );
  for (const [batch, quantity] of [
    ["A", 1],
    ["B", 3],
  ])
    await run("receive", { product_id, batch, quantity, expiry: null });
  const items = [{ product_id, qty: 3 }],
    bill = calculate([p], items);
  const sold = await run("sale", {
    items,
    customer_id: "c1",
    payments: [
      { method: "Cash", amount: bill.total - 103 },
      { method: "Store credit", amount: 103 },
    ],
  });
  const sale = async () =>
    (await transaction(tenant.id, (q) => q.sales({ id: sold.id })))[0] as any;
  await transaction(tenant.id, (q) =>
    q.change("products", { id: product_id }, { $set: { price: 3000 } }),
  );
  const one = [{ product_id, qty: 1 }];
  const debit = {
    id: sold.id,
    product_id,
    taxable: 101,
    amount: 119,
    reason: "Correct unit price",
    revision: 0,
    confirmed: true,
  };
  await assert.rejects(
    run("debitNote", debit, randomUUID(), { ...owner, role: "cashier" }),
    /Permission/,
  );
  await assert.rejects(run("debitNote", { ...debit, amount: 120 }), /amount/);
  const issued = await run("debitNote", debit);
  assert.equal(issued.tax, 18);
  await assert.rejects(run("debitNote", debit), /Reopen/);
  const original = await sale();
  assert.equal(original.total, bill.total);
  assert.equal(original.debits.length, 1);
  const first = quoteReturn(original, one);
  assert.equal(first.total, 787);
  assert.throws(() => quoteReturn(original, [...one, ...one]));
  assert.throws(() => quoteReturn(original, [{ product_id, qty: 0.5 }]));
  assert.throws(() =>
    quoteReturn(
      { ...original, payments: [{ method: "Cash", amount: 1 }] },
      one,
    ),
  );
  const data = {
    id: sold.id,
    items: one,
    amount: first.total,
    revision: 0,
    confirmed: true,
  };
  await assert.rejects(run("returnItems", { ...data, amount: 1 }), /amount/);
  await assert.rejects(
    run("returnItems", { ...data, confirmed: false }),
    /confirm/,
  );
  await assert.rejects(
    run("returnItems", data, randomUUID(), {
      ...owner,
      role: "cashier",
      id: "other",
    }),
    /unavailable/,
  );
  const id = randomUUID();
  const note = await run("returnItems", data, id);
  assert.deepEqual(await run("returnItems", data, id), note);
  await assert.rejects(run("returnItems", data), /Reopen/);
  await assert.rejects(run("refund", { id: sold.id }), /Reopen/);
  const partial = await sale();
  assert.equal(partial.status, "Partially refunded");
  assert.equal(netTotal(partial), bill.total - first.total);
  assert.equal(remaining(partial)[0].qty, 2);
  const next = {
    ...data,
    revision: 1,
    amount: quoteReturn(partial, one).total,
  };
  const race = await Promise.allSettled([
    run("returnItems", next),
    run("returnItems", next),
  ]);
  assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
  const last = await sale();
  await run("returnItems", {
    ...data,
    revision: 2,
    amount: quoteReturn(last, one).total,
  });
  const complete = await sale();
  assert.equal(complete.status, "Refunded");
  assert.equal(complete.refundTotal, bill.total);
  const { invoiceRows } = await import("../shared/invoice");
  const printed = invoiceRows(complete, complete.seller, "")
    .flatMap((r) => r.cells)
    .join(" ");
  assert.match(printed, /Credit note CN-/);
  assert.match(printed, /Debit note DN-/);
  assert.equal(
    netPayments(complete).every((p) => !p.amount),
    true,
  );
  for (const field of ["tax", "discount"])
    assert.equal(
      remaining(complete)[0][field === "tax" ? "tax_amount" : "discount"],
      0,
    );
  assert.deepEqual(await customer(), before);
  assert.equal((await scoped("products", { id: product_id }))[0].stock, 4);
  assert.deepEqual(
    (await scoped("lots", { product_id })).map((l) => l.quantity).sort(),
    [1, 3],
  );
  const replacement = {
    items: one,
    customer_id: "c1",
    payments: [{ method: "Cash", amount: 3540 }],
    exchange: { id: sold.id, reference: note.reference },
  };
  const exchanged = await run("sale", replacement);
  assert.equal((await sale()).credits[0].replacement, exchanged.reference);
  await assert.rejects(run("sale", replacement), /unused/);
  assert.equal((await scoped("products", { id: product_id }))[0].stock, 3);
});
