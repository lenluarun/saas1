import { hsnReport, validGstin } from "../shared/gst";
import nodemailer from "nodemailer";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHmac } from "node:crypto";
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
  const { db, client } = (await import("../server/db")).connection();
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
  assert.ok(validGstin("27AAPFU0939F1ZV"));
  assert.equal(validGstin("27AAPFU0939F1ZW"), false);
  await call(
    "/settings",
    owner,
    {
      name: tenant.name,
      brand: { ...brand, taxSystem: "GST", taxId: "27AAPFU0939F1ZW" },
    },
    400,
  );
  await call("/settings", owner, { name: tenant.name, brand });
  const product = {
    ...products[0],
    hsn: "0901",
    price: 10000,
    regular: 12000,
    tax: 1800,
  };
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
  await action(
    cashier,
    clerk.id,
    "sale",
    { ...sale, gstin: "27AAPFU0939F1ZW" },
    400,
  );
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
  assert.deepEqual(
    hsnReport([...now.sales, { ...now.sales[0], status: "Refunded" }]),
    [{ code: "0901", rate: 1800, taxable: 18000, tax: 3240, total: 21240 }],
  );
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
  for (const width of [58, 80]) {
    const response = await call(
      "/public/receipt/" + sold.token + "/pdf?width=" + width + "mm",
    );
    const doc = await PDFDocument.load(await response.arrayBuffer());
    assert.equal(doc.getPageCount(), 1);
    assert.ok(Math.abs((doc.getPage(0).getWidth() * 25.4) / 72 - width) < 0.01);
  }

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
  await action(
    cashier,
    clerk.id,
    "whatsappReceipt",
    { id: sold.id, to: "919876543210" },
    400,
  );
  await action(
    cashier,
    clerk.id,
    "emailReceipt",
    { id: sold.id, to: "CUSTOMER@example.invalid" },
    400,
  );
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
      if (String(url).endsWith("/media")) {
        const file = (init?.body as FormData).get("file") as File;
        assert.equal(file.type, "application/pdf");
        assert.equal(
          Buffer.from(await file.arrayBuffer())
            .subarray(0, 4)
            .toString(),
          "%PDF",
        );
        return Response.json({ id: "uploaded-test" });
      }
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
  assert.equal(whatsapp.document.id, "uploaded-test");
  assert.ok(!whatsapp.document.link);
  assert.match(whatsapp.document.caption, /Savings/);
  assert.doesNotMatch(whatsapp.document.caption, /https?:/);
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
  await call("/delivery", cashier, undefined, 403);
  assert.equal((await (await call("/delivery", second)).json()).rows.length, 0);
  const testWA = {
    kind: "WhatsApp",
    business: "22222222",
    phone: "12345678",
    token: randomUUID(),
    appSecret: randomUUID(),
    verify: randomUUID(),
    template: "invoice",
    language: "en_US",
  };
  const setup = {
    kind: testWA.kind,
    password: credentials.password,
    action: "save",
    settings: testWA,
  };
  await call("/delivery/connect", owner, { ...setup, password: "wrong" }, 400);
  await call("/delivery/connect", cashier, setup, 403);
  const endpoint = base + "/webhooks/whatsapp/" + tenant.id;
  async function statusUpdate(
    status: string,
    key: string = testWA.appSecret,
    id = "test",
  ) {
    const body = JSON.stringify({
      object: "whatsapp_business_account",
      entry: [
        {
          id: testWA.business,
          changes: [
            {
              value: {
                metadata: { phone_number_id: testWA.phone },
                statuses: [{ id, status }],
              },
            },
          ],
        },
      ],
    });
    return fetch(endpoint, {
      method: "POST",
      body,
      headers: {
        "content-type": "application/json",
        "x-hub-signature-256":
          "sha256=" + createHmac("sha256", key).update(body).digest("hex"),
      },
    });
  }
  try {
    globalThis.fetch = async (url, init) => {
      if (String(url).startsWith(base + "/")) return realFetch(url, init);
      assert.ok(String(url).startsWith("https://graph.facebook.com/"));
      if (String(url).includes("/phone_numbers"))
        return Response.json({ data: [{ id: testWA.phone }] });
      if (String(url).includes("/message_templates"))
        return Response.json({
          data: [
            {
              status: "APPROVED",
              language: "en_US",
              name: "invoice",
              components: [
                { type: "HEADER", format: "DOCUMENT" },
                { type: "BODY", text: "Here is your PDF {{1}}" },
              ],
            },
          ],
        });
      if (String(url).endsWith("/media"))
        return Response.json({ id: "upload" });
      if (String(url).endsWith("/messages")) {
        whatsapp = JSON.parse(String(init?.body));
        return Response.json({ messages: [{ id: "resent" }] });
      }
      return Response.json({ id: testWA.phone });
    };
    await call("/delivery/connect", owner, setup);
    await call("/delivery/connect", owner, {
      kind: "WhatsApp",
      password: credentials.password,
      action: "check",
    });
    const history = await (await call("/delivery", owner)).json();
    assert.equal(history.rows.length, 2);
    for (const hidden of [
      testWA.token,
      testWA.verify,
      testWA.appSecret,
      "/api/public/",
      "expected",
      "encrypted",
    ])
      assert.equal(JSON.stringify(history).includes(hidden), false);
    assert.equal(
      (
        await fetch(
          endpoint +
            "?hub.mode=subscribe&hub.verify_token=" +
            testWA.verify +
            "&hub.challenge=12345",
        )
      ).status,
      200,
    );
    assert.equal((await statusUpdate("failed", "invalid")).status, 403);
    assert.equal((await statusUpdate("failed")).status, 200);
    const job = history.rows.find((r: any) => r.kind === "WhatsApp").id;
    await call("/delivery/retry", owner, { id: job }, 400);
    await call("/delivery/retry", second, { id: job, confirmed: true }, 400);
    await call("/delivery/retry", owner, { id: job, confirmed: true });
    await call("/delivery/retry", owner, { id: job, confirmed: true }, 400);
    await dispatchJobs();
    assert.equal(whatsapp.type, "template");
    assert.equal(
      whatsapp.template.components[0].parameters[0].document.id,
      "upload",
    );
    assert.match(whatsapp.template.components[1].parameters[0].text, /Savings/);
    const filter = { tenant_id: tenant.id, id: job };
    assert.equal(
      (await db.collection("outbox").findOne(filter))?.providerId,
      "resent",
    );
    await statusUpdate("failed");
    assert.equal(
      (await db.collection("outbox").findOne(filter))?.state,
      "sent",
    );
    for (const next of ["delivered", "read", "sent", "failed"])
      assert.equal(
        (await statusUpdate(next, testWA.appSecret, "resent")).status,
        200,
      );
    assert.equal(
      (await db.collection("outbox").findOne(filter))?.providerStatus,
      "read",
    );
    nodemailer.createTransport = (() => ({
      verify: async () => true,
      close() {},
    })) as any;
    const mail = {
      kind: "Email",
      host: "smtp.gmail.com",
      address: "test@example.invalid",
      appPassword: randomUUID(),
    };
    await call("/delivery/connect", owner, {
      kind: "Email",
      password: credentials.password,
      action: "save",
      settings: mail,
    });
    assert.equal(
      JSON.stringify(await (await call("/delivery", owner)).json()).includes(
        mail.appPassword,
      ),
      false,
    );
  } finally {
    globalThis.fetch = realFetch;
    nodemailer.createTransport = transport;
  }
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
  assert.equal(mail?.state, "waiting");
  const list = "/dispatch/" + a.id;
  const [issued] = await (await call(list, owner)).json();
  assert.match(issued.number, /^[A-Za-z0-9!_+-]{10}$/);
  const waitJobs = { ids: [issued.id], jobs: [issued.job] };
  await call(list, owner, { ...waitJobs, action: "draft" });
  await call(
    list,
    owner,
    { ...waitJobs, action: "send", confirmed: true },
    400,
  );
  await call(list, owner, { ...waitJobs, action: "waiting" });
  await call(list, owner, { ...waitJobs, action: "send" }, 400);
  const ticketFile = await call(list, owner, { ...waitJobs, action: "file" });
  assert.equal(
    Buffer.from(await ticketFile.arrayBuffer())
      .subarray(0, 4)
      .toString(),
    "%PDF",
  );
  await call(list, owner, { ...waitJobs, action: "send", confirmed: true });
  await call(
    list,
    owner,
    { ...waitJobs, action: "send", confirmed: true },
    400,
  );
  try {
    nodemailer.createTransport = (() => ({
      sendMail: async (job: any) => {
        mailJob = job;
      },
    })) as any;
    await dispatchJobs();
  } finally {
    nodemailer.createTransport = transport;
  }
  assert.equal(mailJob.to, "ticket@example.invalid");
  assert.doesNotMatch(mailJob.text, /https?:/);
  assert.equal(
    mailJob.attachments[0].content.subarray(0, 4).toString(),
    "%PDF",
  );
  const gate = await join("gate@example.invalid", "gate", a.id);
  const gateData = await data(gate);
  await call(list, gate, undefined, 403);
  assert.equal(
    (
      await action(gate, gateData.user.id, "checkin", {
        token: issued.number,
        event_id: a.id,
        gate: "North 1",
      })
    ).status,
    "valid",
  );
  const [entry] = await (await call(list, owner)).json();
  assert.equal(entry.scanner, gateData.user.name);
  assert.equal(entry.gate, "North 1");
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
  // A Google connector can read this business only and claim explicitly confirmed mail.
  await call("/workspace", gate, undefined, 403);
  await call(
    "/workspace",
    owner,
    { action: "connect", mail: true, password: "incorrect" },
    400,
  );
  await call(
    "/workspace",
    owner,
    { action: "connect", mail: true, password: credentials.password },
    400,
  );
  await db
    .collection("tenants")
    .updateOne({ id: tenant.id }, { $set: { plan: "Starter" } });
  const { key } = await (
    await call("/workspace", owner, {
      action: "connect",
      mail: true,
      password: credentials.password,
    })
  ).json();
  async function rpc(
    auth: string,
    method: string,
    params: any = {},
    expected = 200,
  ) {
    const res = await fetch(base + "/api/workspace/mcp", {
      method: "POST",
      headers: {
        authorization: "Bearer " + auth,
        "content-type": "application/json",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    assert.equal(res.status, expected);
    if (expected !== 200) return;
    const result = (await res.json()).result;
    if (method === "tools/call")
      return result.isError ? false : JSON.parse(result.content[0].text);
    return result;
  }
  const conn = (await rpc(key, "lenlu/pair")).token;
  await rpc(key, "lenlu/pair", {}, 401);
  await rpc(conn, "initialize");
  const tool = (name: string, args: any = {}) =>
    rpc(conn, "tools/call", { name, arguments: args });
  const sheets = (await rpc(conn, "tools/list")).tools.find(
    (v: any) => v.name === "read_sheet",
  ).inputSchema.properties.sheet.enum;
  assert.equal(sheets.length, 19);
  const report = {
    book: "qaWorkbook012345",
    folder: "qaFolder012345",
    counts: Object.fromEntries(sheets.map((s: string) => [s, 0])),
  };
  assert.equal(
    await tool("sync_complete", { ...report, counts: { Products: 1 } }),
    false,
  );
  await tool("sync_failed");
  assert.ok((await (await call("/workspace", owner)).json()).lastFailure);
  assert.deepEqual(await tool("sync_complete", report), { ok: true });
  assert.equal(
    await tool("sync_complete", { ...report, book: "anotherWorkbook" }),
    false,
  );
  const status = await (await call("/workspace", owner)).json();
  assert.deepEqual(status.counts, report.counts);
  assert.equal(status.lastFailure, undefined);
  assert.equal(status.folder, report.folder);
  assert.equal(JSON.stringify(status).includes(conn), false);
  for (const sheet of sheets) {
    const page = await tool("read_sheet", { sheet });
    assert.ok(page.fields, sheet);
    assert.equal(
      page.rows.every((r: any) => r.length === page.fields.length),
      true,
    );
    if (sheet === "Products") assert.equal(page.rows.length, 50);
    if (sheet === "Admissions")
      assert.ok(JSON.stringify(page).includes("North 1"));
    assert.equal(JSON.stringify(page).includes(issued.number), false);
  }
  assert.equal(await tool("read_sheet", { sheet: "integrations" }), false);
  assert.equal(await tool("claim_email"), null);
  const stage = await action(owner, user.id, "issue", {
    event_id: a.id,
    tier: "Pass",
    delivery: "Email",
    to: "script@example.invalid",
  });
  assert.equal(await tool("claim_email"), null);
  const queued = (await (await call(list, owner)).json()).find(
    (v: any) => v.id === stage.id,
  );
  await call(list, owner, {
    ids: [stage.id],
    jobs: [queued.job],
    action: "send",
    confirmed: true,
  });
  const letter = await tool("claim_email");
  assert.equal(letter.to, "script@example.invalid");
  assert.equal(
    Buffer.from(letter.bytes, "base64").subarray(0, 4).toString(),
    "%PDF",
  );
  assert.equal(await tool("claim_email"), null);
  assert.equal(
    await tool("finish_email", {
      job: letter.job,
      lease: randomUUID(),
      ok: true,
    }),
    false,
  );
  assert.equal(
    (
      await tool("finish_email", {
        job: letter.job,
        lease: letter.lease,
        ok: true,
      })
    ).ok,
    true,
  );
  await call("/studio/deliver", owner, {
    id: bill.id,
    version: bill.version,
    kind: "Email",
    to: "client@example.invalid",
  });
  await call(
    "/studio/deliver",
    owner,
    {
      id: bill.id,
      version: bill.version,
      kind: "Email",
      to: "client@example.invalid",
    },
    400,
  );
  const attachment = await tool("claim_email");
  assert.equal(attachment.to, "client@example.invalid");
  assert.equal(
    Buffer.from(attachment.bytes, "base64").subarray(0, 4).toString(),
    "%PDF",
  );
  // A second active sender must never replace the primary's keys or workbook.
  const add = (label: string, status = 200, mail = true) =>
    call(
      "/workspace",
      owner,
      {
        action: "connect",
        label,
        mail,
        password: credentials.password,
      },
      status,
    );
  await add("Blocked on Starter", 400);
  await db
    .collection("tenants")
    .updateOne(
      { id: tenant.id },
      { $set: { plan: "Growth", google_extras: 1 } },
    );
  const pending = await (await add("Backup")).json();
  await add("Pending already uses a slot", 400);
  const backup = (await rpc(pending.key, "lenlu/pair")).token;
  const other = (name: string, args: any = {}) =>
    rpc(backup, "tools/call", { name, arguments: args });
  assert.deepEqual(
    await other("sync_complete", { ...report, book: "secondWorkbook123" }),
    { ok: true },
  );
  const connected = await (await call("/workspace", owner)).json();
  assert.equal(connected.limit, 2);
  assert.deepEqual(
    connected.accounts.map((a: any) => a.book),
    [report.book, "secondWorkbook123"],
  );
  assert.equal(JSON.stringify(connected).includes(backup), false);
  assert.equal(
    connected.accounts.some((a: any) => a.hash || a.setup),
    false,
  );
  const queueMail = async (to: string) =>
    call("/studio/deliver", owner, {
      id: bill.id,
      version: bill.version,
      kind: "Email",
      to: to + "@example.invalid",
    });
  const finish = (msg: any, ok: boolean, uncertain = false) => ({
    job: msg.job,
    lease: msg.lease,
    ok,
    uncertain,
  });
  await queueMail("quota");
  assert.equal(await other("claim_email"), null);
  await tool("mail_unavailable");
  const viaBackup = await other("claim_email");
  assert.equal(viaBackup.to, "quota@example.invalid");
  assert.equal(await tool("finish_email", finish(viaBackup, true)), false);
  assert.deepEqual(await other("finish_email", finish(viaBackup, true)), {
    ok: true,
  });
  await queueMail("rejection");
  const first = await tool("claim_email");
  assert.equal(first.to, "rejection@example.invalid");
  assert.deepEqual(await tool("finish_email", finish(first, false)), {
    ok: true,
  });
  assert.equal(await tool("claim_email"), null);
  const alternate = await other("claim_email");
  assert.equal(alternate.job, first.job);
  assert.notEqual(alternate.lease, first.lease);
  assert.equal(await tool("finish_email", finish(first, true)), false);
  await other("finish_email", finish(alternate, true));
  await queueMail("uncertain");
  const lost = await tool("claim_email");
  await tool("finish_email", finish(lost, false, true));
  assert.equal(await other("claim_email"), null);
  assert.equal(
    (await db.collection("outbox").findOne({ id: lost.job }))?.state,
    "failed",
  );
  await queueMail("silent");
  await db
    .collection("outbox")
    .updateOne(
      { tenant_id: tenant.id, "payload.to": "silent@example.invalid" },
      { $set: { created_at: new Date(Date.now() - 480000) } },
    );
  const late = await other("claim_email");
  assert.equal(late.to, "silent@example.invalid");
  await other("finish_email", finish(late, true));
  await db
    .collection("tenants")
    .updateOne({ id: tenant.id }, { $set: { google_extras: 0 } });
  await rpc(backup, "tools/list", {}, 403);
  await rpc(conn, "tools/list");
  await call("/workspace", owner, {
    action: "disconnect",
    accountId: pending.id,
    password: credentials.password,
  });
  await rpc(backup, "initialize", {}, 401);
  await rpc(conn, "initialize");
  const issueDirect = {
    event_id: a.id,
    tier: "Pass",
    delivery: "Email",
    to: "direct@example.invalid",
    direct: true,
  };
  await action(owner, user.id, "issue", issueDirect, 400);
  const directId = randomUUID();
  const direct = await action(
    owner,
    user.id,
    "issue",
    { ...issueDirect, confirmed: true },
    200,
    directId,
  );
  assert.equal(direct.queued, true);
  assert.deepEqual(
    await action(
      owner,
      user.id,
      "issue",
      { ...issueDirect, confirmed: true },
      200,
      directId,
    ),
    direct,
  );
  const googleLetter = await tool("claim_email");
  assert.equal(googleLetter.to, issueDirect.to);
  assert.equal(await tool("claim_email"), null);
  const request = {
    action: "stage",
    ids: [ticket.id],
    jobs: [],
    channel: "WhatsApp",
    to: "+919876543210",
    direct: true,
  };
  const south = "/dispatch/" + b.id;
  await call(south, owner, request, 400);
  const confirmed = { ...request, confirmed: true };
  await call(south, gate, confirmed, 403);
  await call(south, second, confirmed, 400);
  await call(
    list,
    owner,
    { ...confirmed, ids: [issued.id], jobs: [issued.job] },
    400,
  );
  assert.equal(
    (await (await call(south, owner, confirmed)).json()).queued,
    true,
  );
  await call(south, owner, confirmed, 400);
  const active = await db
    .collection("outbox")
    .find({ tenant_id: tenant.id, "payload.ticket": ticket.id })
    .toArray();
  assert.equal(active.length, 1);
  assert.equal(active[0].state, "pending");
  assert.equal(active[0].payload.to, "919876543210");
  assert.equal(active[0].kind, "WhatsApp");
  await call("/workspace", owner, {
    action: "disconnect",
    password: credentials.password,
  });
  await rpc(conn, "tools/list", {}, 401);
  const stopped = await db
    .collection("outbox")
    .findOne({ tenant_id: tenant.id, id: googleLetter.job });
  assert.equal(stopped?.state, "failed");
  assert.equal(stopped?.lease, undefined);
  // Preserve the one deployed MCP credential through a Free-plan rollout.
  const { digest } = await import("../server/crypto");
  await db
    .collection("tenants")
    .updateOne({ id: tenant.id }, { $set: { plan: "Free" } });
  await db.collection("integrations").updateOne(
    { tenant_id: tenant.id },
    {
      $set: {
        workspace: {
          owner: user.id,
          mail: true,
          active: true,
          expires: new Date(Date.now() + 60000),
          hash: digest(conn),
        },
      },
    },
  );
  await rpc(conn, "initialize");
  await add("No more on Free", 400);
  await queueMail("legacy");
  const original = await tool("claim_email");
  assert.equal(original.to, "legacy@example.invalid");
  await tool("finish_email", finish(original, true));
  await call("/workspace", owner, {
    action: "disconnect",
    accountId: "original",
    password: credentials.password,
  });
  await rpc(conn, "initialize", {}, 401);
  await add("No replacement on Free", 400);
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
