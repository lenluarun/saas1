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
  [tenant] = await query("select * from tenants");
  [owner] = await query("select * from staff where agency=true");
});
after(async () => {
  await rm(dir, { recursive: true, force: true });
});
test("row policies isolate identical product keys and reject foreign-tenant writes", async () => {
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
    assert.deepEqual(await q("select * from products"), []);
    await q(
      "insert into products(tenant_id,id,name,sku,barcode,symbology,category,price,stock,reorder) values('other','p0','Other coffee','MM-1001','0000000000000','ean13','Pantry',900,20,5)",
    );
  });
  assert.equal(
    (
      await transaction("maple", (q) =>
        q("select name from products where id='p0'"),
      )
    )[0].name,
    "House Blend Coffee",
  );
  await assert.rejects(
    transaction("other", (q) =>
      q("insert into holds values('maple','x','bad','[]')"),
    ),
    /row-level security/,
  );
  const [other] = await query("select * from tenants where id='other'");
  const [staff] = await query("select * from staff where tenant_id='other'");
  assert.equal((await snapshot(staff, other)).sales.length, 0);
});
test("pricing applies BOGO, bundle and coupon before tax", async () => {
  const p = await query("select * from products where tenant_id='maple'");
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
  const products = await transaction("maple", (q) =>
      q("select * from products"),
    ),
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
    (
      await transaction("maple", (q) =>
        q("select stock from products where id='p0'"),
      )
    )[0].stock;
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
  assert.equal(
    (await query("select * from outbox where kind='Dispatch'")).length,
    1,
  );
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
    q("select * from products where id='p0'"),
  );
  const bill = calculate([p], [{ product_id: p.id, qty: 2 }]);
  const s = await run("sale", {
    items: [{ product_id: p.id, qty: 2 }],
    payments: [{ method: "Cash", amount: bill.total }],
  });
  const lot = async () =>
    (
      await transaction("maple", (q) =>
        q("select quantity from lots where batch='TEST-FEFO'"),
      )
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
    q("select * from sales where id=$1", [claims.id]),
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
    q("select id from events where name='Test capacity'"),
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
  assert.equal(
    (await query("select id from products where sku='IMPORT-A'")).length,
    0,
  );
  const id = randomUUID();
  await run("importProducts", { rows: [row] }, id);
  await run("importProducts", { rows: [row] }, id);
  const [product] = await query(
    "select p.price,p.tax,p.stock,(select sum(quantity) from lots where tenant_id=p.tenant_id and product_id=p.id) quantity from products p where sku='IMPORT-A'",
  );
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
