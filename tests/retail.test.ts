import nodemailer from "nodemailer";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { invoiceSummary } from "../shared/model";
import { PDFDocument } from "pdf-lib";
Object.assign(process.env, {
  NODE_ENV: "test",
  DEMO_MODE: "false",
  ADMIN_EMAIL: "admin@example.invalid",
  ADMIN_PASSWORD: randomUUID(),
  QR_SECRET: randomUUID(),
});
delete process.env.SETUP_TOKEN;

test("store signup, tenant boundaries, device queue, GST, loyalty, PDFs, branches, event scopes and archived refunds", async (t) => {
  const { app } = await import("../server/index");
  const { db, client } = await import("../server/db");
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = "http://127.0.0.1:" + (server.address() as any).port;
  t.after(async () => {
    server.close();
    await db.dropDatabase();
    await client.close();
  });
  async function call(path: string, cookie = "", body?: object, status = 200) {
    const r = await fetch(base + "/api" + path, {
      headers: { cookie, "content-type": "application/json" },
      method: body ? "POST" : "GET",
      body: body ? JSON.stringify(body) : undefined,
    });
    if (r.status !== status)
      assert.fail(path + " " + r.status + " " + (await r.text()).slice(0, 240));
    return r;
  }
  const cookie = (r: Response) => r.headers.get("set-cookie")!.split(";")[0];
  const data = async (c: string) => (await call("/data", c)).json();
  const credentials = {
    email: "shop@example.invalid",
    password: randomUUID(),
    owner: "Operator",
    name: "Test shop",
    agency: true,
    starter: true,
  };
  const owner = cookie(await call("/signup", "", credentials));
  const { user, tenant, products } = await data(owner);
  assert.equal(user.agency, false);
  assert.equal(products.length, 50);
  assert.equal(new Set(products.map((p: any) => p.barcode)).size, 50);
  for (const product of products) {
    assert.match(product.barcode, /^\d{13}$/);
    assert.equal(
      (await readFile("public" + product.image)).readUInt16BE(),
      0xffd8,
    );
  }
  await call("/agency", owner, undefined, 403);
  const action = async (
    c: string,
    actor: string,
    kind: string,
    input: any,
    status = 200,
    id = randomUUID(),
  ) =>
    (
      await call(
        "/action/" + kind,
        c,
        { id, actor, tenant: tenant.id, input },
        status,
      )
    ).json();
  const brand = {
    ...tenant.brand,
    couponCode: "SAVE",
    couponPercent: 10,
    upi: "test@bank",
  };
  await call("/settings", owner, { name: tenant.name, brand });
  const product = { ...products[0], price: 10000, regular: 12000, tax: 1800 };
  await action(owner, user.id, "product", product);
  async function join(email: string, role: string, event_id?: string) {
    const { token } = await (
      await call("/team/invite", owner, { email, role, event_id })
    ).json();
    const input = {
      email,
      invite: token,
      owner: "Worker",
      password: randomUUID(),
      role: "owner",
    };
    const staff = cookie(await call("/signup", "", input));
    await call("/signup", "", input, 400);
    return staff;
  }
  const cashier = await join("cashier@example.invalid", "cashier");
  const clerk = (await data(cashier)).user;
  assert.equal(clerk.role, "cashier");
  await action(cashier, clerk.id, "starter", { confirm: tenant.id }, 403);
  await call("/team/branches", cashier, undefined, 403);
  const { token } = await (await call("/register/pair", cashier, {})).json();
  const scan = { token, id: randomUUID(), code: "item:" + product.barcode };
  await call("/scan", "", scan);
  await call("/scan", "", scan);
  await call("/scan", "", { ...scan, code: "unknown" }, 400);
  const poll = async (c: string, ack: string[] = [], stop = false) =>
    (await call("/register/poll", c, { token, ack, stop })).json();
  assert.deepEqual(await poll(owner), { ended: true });
  assert.deepEqual((await poll(cashier)).pending, [
    { id: scan.id, product: product.id },
  ]);
  assert.deepEqual(await poll(cashier, [scan.id], true), { ended: true });
  await call("/scan", "", scan, 400);
  const sale = {
    items: [{ product_id: product.id, qty: 1 }],
    coupon: "SAVE",
    phone: "9876543210",
    payments: [{ method: "UPI", amount: 10620 }],
  };
  const op = randomUUID();
  const sold = await action(cashier, clerk.id, "sale", sale, 200, op);
  assert.deepEqual(
    await action(cashier, clerk.id, "sale", sale, 200, op),
    sold,
  );
  await action(cashier, clerk.id, "sale", {
    ...sale,
    phone: "+91 98765 43210",
  });
  const now = await data(owner);
  assert.equal(now.customers.length, 1);
  assert.equal(now.customers[0].points, 212);
  assert.equal(now.products[0].stock, 22);
  assert.deepEqual(invoiceSummary(now.sales[0], brand.taxSystem), [
    ["Subtotal", 12000],
    ["Product discount", -2000],
    ["Coupon SAVE", -1000],
    ["CGST 9%", 810],
    ["SGST 9%", 810],
    ["Total", 10620],
  ]);
  const publicReceipt = await (
    await call("/public/receipt/" + sold.token)
  ).json();
  assert.equal(publicReceipt.sale.customer_id, undefined);
  assert.equal(publicReceipt.tenant.brand.couponCode, undefined);
  const pdf = async (path: string) => {
    const r = await call("/public/" + path + "/pdf");
    assert.equal(r.headers.get("content-type"), "application/pdf");
    assert.equal(
      (await PDFDocument.load(await r.arrayBuffer())).getPageCount(),
      1,
    );
  };
  await pdf("receipt/" + sold.token);
  // Verify outbox routing only. No messages leave the test replica.
  process.env.TENANT_CONNECTIONS = JSON.stringify({
    [tenant.id]: {
      WA_PHONE_ID: "12345678",
      WA_TOKEN: "test-only",
      SMTP_URL: "smtps://mail.example.invalid",
      MAIL_FROM: "store@example.invalid",
    },
  });
  await action(cashier, clerk.id, "whatsappReceipt", {
    id: sold.id,
    to: "919876543210",
  });
  await action(cashier, clerk.id, "emailReceipt", {
    id: sold.id,
    to: "customer@example.invalid",
  });
  const jobs = await db
    .collection("outbox")
    .find({ tenant_id: tenant.id })
    .toArray();
  assert.equal(jobs.length, 2);
  for (const job of jobs) {
    assert.equal(
      job.payload.to,
      job.kind === "Email" ? "customer@example.invalid" : "919876543210",
    );
    assert.equal(job.payload.filename, sold.reference + ".pdf");
    const result = await fetch(base + new URL(job.payload.pdf).pathname);
    assert.equal(result.status, 200);
    assert.equal(result.headers.get("content-type"), "application/pdf");
  }

  const { dispatchJobs } = await import("../server/integrations");
  const realFetch = globalThis.fetch;
  const transport = nodemailer.createTransport;
  let whatsapp: any, mailJob: any;
  try {
    globalThis.fetch = async (url, init) => {
      assert.match(String(url), /^https:\/\/graph.facebook.com\//);
      whatsapp = JSON.parse(String(init?.body));
      return Response.json({ messages: [{ id: "test" }] });
    };
    nodemailer.createTransport = (() => ({
      sendMail: async (job: any) => {
        mailJob = job;
      },
    })) as any;
    await dispatchJobs();
  } finally {
    globalThis.fetch = realFetch;
    nodemailer.createTransport = transport;
  }
  assert.equal(whatsapp.type, "document");
  assert.equal(whatsapp.to, "919876543210");
  assert.match(whatsapp.document.link, /\/pdf$/);
  assert.equal(
    mailJob.attachments[0].content.subarray(0, 4).toString(),
    "%PDF",
  );
  assert.equal(
    await db
      .collection("outbox")
      .countDocuments({ tenant_id: tenant.id, state: "sent" }),
    2,
  );
  const document = {
    title: "Invoice",
    customer: "Test customer",
    address: "",
    date: "2026-03-01",
    due: "2026-03-15",
    currency: "INR",
    template: "Grid",
    items: [
      { label: "Item", quantity: 1, price: 10000, discount: 10, tax: 18 },
    ],
    notes: "",
    merchantUpi: true,
    payment: "",
    coupon: "SAVE",
    couponPercent: 100,
  };
  const bill = await (
    await call("/studio/bills", owner, { version: 0, document })
  ).json();
  assert.equal(bill.total, 9558);
  assert.equal(new URL(bill.document.payment).searchParams.get("am"), "95.58");
  assert.equal(
    new URL(bill.document.payment).searchParams.get("pa"),
    "test@bank",
  );
  await pdf("bill/" + bill.token);
  const branch = {
    ...credentials,
    email: "branch@example.invalid",
    name: "Branch",
    address: "Street",
    starter: false,
  };
  const { id } = await (await call("/team/branches", owner, branch)).json();
  const second = cookie(await call("/login", "", branch));
  const separate = await data(second);
  assert.equal(separate.tenant.id, id);
  assert.equal(separate.tenant.parent_id, tenant.id);
  assert.equal(
    separate.products.length +
      separate.sales.length +
      separate.customers.length,
    0,
  );
  await action(second, "owner", "sale", sale, 400);
  for (const name of ["North", "South"])
    await action(owner, user.id, "event", {
      name,
      venue: "Hall",
      starts_at: new Date(Date.now() - 10000).toISOString(),
      ends_at: new Date(Date.now() + 3600000).toISOString(),
      tiers: [{ name: "Pass", price: 0, capacity: 10, group: 1 }],
    });
  const [a, b] = (await data(owner)).events;
  await action(owner, user.id, "issue", {
    event_id: a.id,
    tier: "Pass",
    delivery: "Email",
    to: "ticket@example.invalid",
  });
  const mail = await db
    .collection("outbox")
    .findOne({ tenant_id: tenant.id, "payload.to": "ticket@example.invalid" });
  assert.match(mail?.payload.message, /\/pass\/tm1\./);
  const gate = await join("gate@example.invalid", "gate", a.id);
  const gateData = await data(gate);
  assert.equal(gateData.events.length, 1);
  assert.equal(gateData.events[0].id, a.id);
  await call("/passlist/" + b.id, gate, undefined, 403);
  await call("/register/pair", gate, {}, 403);
  const ticket = await action(owner, user.id, "issue", {
    event_id: b.id,
    tier: "Pass",
  });
  assert.equal(
    (
      await action(gate, gateData.user.id, "checkin", {
        token: ticket.token,
        event_id: b.id,
        gate: "A",
      })
    ).status,
    "invalid",
  );
  await action(owner, user.id, "starter", { confirm: tenant.id });
  await action(owner, user.id, "refund", { id: sold.id });
  const refreshed = await data(owner);
  assert.equal(refreshed.products.length, 50);
  assert.equal(refreshed.products[0].stock, 24);
  assert.notEqual(refreshed.products[0].id, product.id);
  assert.equal(refreshed.customers[0].points, 106);
  assert.equal(refreshed.sales.length, 2);
  assert.equal((await data(second)).products.length, 0);
});
