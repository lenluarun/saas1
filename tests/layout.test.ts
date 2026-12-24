import { PDFDocument, PDFName, PDFDict } from "pdf-lib";
import { ticketPdf } from "../server/pdf";
import { test } from "node:test";
import assert from "node:assert/strict";
import { googleScript } from "../shared/google";
import { defaultFields, invoiceRows, rollRows } from "../shared/invoice";
import { Script } from "node:vm";
test("Google Apps Script compiles with mail optional and no static Google credentials", () => {
  for (const mail of [false, true]) {
    const source = googleScript("https://example.invalid", "sample", mail);
    assert.doesNotThrow(() => new Script(source));
    assert.equal(source.includes("MailApp.sendEmail"), mail);
  }
});
test("receipt layout preserves GST paise, discount totals, custom fields and QR preferences", () => {
  const fields = defaultFields();
  fields.unshift({ key: "custom", label: "Welcome" });
  const seller = {
    name: "Example",
    brand: { taxSystem: "GST (intra-state)", invoice: { fields } },
  };
  const line = {
    price: 100,
    qty: 1,
    name: "Test",
    regular: 120,
    tax: 500,
    tax_amount: 5,
    total: 105,
    discount: 0,
    product_id: "X",
  };
  const s = {
    id: "test",
    status: "Completed",
    details: { qr: false },
    reference: "X",
    created_at: new Date().toISOString(),
    customer: "Guest",
    customer_id: null,
    cashier: "Clerk",
    subtotal: 200,
    total: 210,
    discount: 0,
    tax: 10,
    channel: "Retail POS",
    payments: [],
    items: [
      { ...line, hsn: "A" },
      { ...line, hsn: "B" },
    ],
  };
  const rows = invoiceRows(s, seller, "https://example.invalid");
  assert.equal(rows[0].cells[0], "Welcome");
  assert.equal(
    rows.some((r) => r.type === "qr"),
    false,
  );
  assert.deepEqual(rows.find((r) => r.cells[0] === "Total")?.cells, [
    "Total",
    "",
    "2.00",
    "0.05",
    "0.05",
    "0.00",
    "0.10",
  ]);
  assert.ok(rollRows(rows).every((r) => r.cells.length <= 2));
  assert.equal(rows.find((r) => r.field === "savings")?.cells[1], "₹0.40");
});

test("Workspace install, scheduled snapshot, immediate refresh and revocation work with a simulated Apps Script account", () => {
  const names =
    "Events Listings Tickets Admissions Bookings Products Inventory Batches Movements Invoices Items Payments Bills Customers Orders Returns Staff Deliveries Activity".split(
      " ",
    );
  const props: any = {},
    tabs: any = {},
    triggers: any[] = [],
    reports: any[] = [];
  let value = "00014",
    status = 200,
    pairs = 0,
    requests = 0,
    sent = 0,
    quota = 1;
  function tab(name: string) {
    const sheet: any = {
      setName: (next: string) => {
        tabs[next] = sheet;
      },
      getLastRow: () => sheet.values?.length || 0,
      getMaxRows: () => 100,
      getMaxColumns: () => 25,
      setFrozenRows() {},
      setColumnWidths() {},
      getRange: () => sheet,
      setNumberFormat() {},
      setValues: (rows: any) => (sheet.values = rows),
      setBackground: () => sheet,
      setFontColor: () => sheet,
      setFontWeight: () => sheet,
    };
    tabs[name] = sheet;
    return sheet;
  }
  const book = {
    getId: () => "workbook1234",
    getSheets: () => [tab("Summary")],
    getSheetByName: (s: string) => tabs[s],
    insertSheet: tab,
  };
  const context: any = {
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (x: string) => props[x],
        setProperty: (x: string, v: string) => (props[x] = v),
        setProperties: (v: any) => Object.assign(props, v),
        deleteProperty: (x: string) => delete props[x],
      }),
    },
    Utilities: {
      getUuid: () => "id",
      base64EncodeWebSafe: () => "project",
      computeDigest: () => [],
      DigestAlgorithm: {},
      newBlob: () => ({}),
      base64Decode: () => [],
    },
    DriveApp: {
      createFolder: () => ({ getId: () => "folder123456" }),
      getFileById: () => ({ moveTo() {} }),
    },
    SpreadsheetApp: { create: () => book, openById: () => book, flush() {} },
    LockService: {
      getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }),
    },
    ScriptApp: {
      getProjectTriggers: () => triggers,
      deleteTrigger: (t: any) => triggers.splice(triggers.indexOf(t), 1),
      newTrigger: (name: string) => ({
        timeBased: () => ({
          everyMinutes: (minutes: number) => ({
            create: () =>
              triggers.push({ minutes, getHandlerFunction: () => name }),
          }),
        }),
      }),
    },
    MailApp: {
      getRemainingDailyQuota: () => quota,
      sendEmail: (m: any) => {
        assert.equal(m.attachments.length, 1);
        sent++;
        quota--;
      },
    },
    UrlFetchApp: {
      fetch: (_: string, req: any) => {
        const { method, params } = JSON.parse(req.payload);
        requests++;
        if (method === "lenlu/pair") pairs++;
        assert.equal(
          req.headers.Authorization,
          "Bearer " + (method === "lenlu/pair" ? "setup" : "test"),
        );
        const result =
          method === "lenlu/pair"
            ? { token: "test" }
            : method === "tools/list"
              ? {
                  tools: [
                    {
                      name: "read_sheet",
                      inputSchema: { properties: { sheet: { enum: names } } },
                    },
                  ],
                }
              : method === "tools/call"
                ? {
                    content: [
                      {
                        text: JSON.stringify(
                          params.name === "read_sheet"
                            ? params.arguments.sheet === "Invoices"
                              ? {
                                  fields: ["status", "total", "refundTotal"],
                                  rows: [
                                    ["Completed", 500, ""],
                                    ["Partially refunded", 600, 50],
                                    ["Refunded", 500, 500],
                                  ],
                                }
                              : {
                                  fields: ["product_id", "sku", "buyer.name"],
                                  rows: [[value, "001", "QA"]],
                                }
                            : params.name === "sync_complete"
                              ? reports.push(params.arguments)
                              : { ok: true },
                        ),
                      },
                    ],
                  }
                : {};
        return {
          getResponseCode: () => status,
          getContentText: () => JSON.stringify({ result }),
        };
      },
    },
  };
  new Script(
    googleScript("https://example.invalid", "setup", true),
  ).runInNewContext(context);
  assert.throws(
    () => context.syncLenlu({ triggerUid: "timer" }),
    /installLenlu/,
  );
  assert.equal(requests, 0);
  status = 401;
  assert.throws(() => context.installLenlu(), /Setup code expired/);
  assert.equal(triggers.length, 0);
  status = 200;
  // Reproduce running syncLenlu from the dropdown before install.
  context.syncLenlu();
  assert.equal(pairs, 2);
  assert.equal(triggers[0].minutes, 5);
  assert.equal(sent, 1);
  assert.equal(Object.keys(tabs).length, 20);
  assert.equal(Object.keys(reports[0].counts).length, 19);
  assert.equal(
    tabs.Summary.values.find((r: any[]) => r[0] === "Net sales INR")[1],
    10.5,
  );
  assert.equal(tabs.Products.values[0].join(","), "Product ID,SKU,Buyer Name");
  value = "00015";
  context.syncLenlu();
  assert.equal(tabs.Products.values[1][0], "00014");
  context.refreshLenlu();
  assert.equal(tabs.Products.values[1][0], "00015");
  assert.equal(reports.length, 2);
  context.installLenlu();
  assert.equal(pairs, 2);
  assert.equal(triggers.length, 1);
  assert.equal(reports.length, 3);
  status = 503;
  assert.throws(() => context.syncLenlu({ triggerUid: "timer" }), /HTTP 503/);
  assert.equal(props.lenluKey, "test");
  assert.equal(triggers.length, 1);
  status = 401;
  assert.throws(() => context.syncLenlu(), /disconnected/);
  assert.equal(triggers.length, 0);
  assert.equal(props.lenluKey, undefined);
  const before = requests;
  assert.throws(() => context.refreshLenlu(), /fresh private script/);
  assert.equal(requests, before);
});

test("DM Sans ticket expands to keep long fields clear of the QR on one page", async () => {
  const pass = {
    id: "test",
    name: "Market Day",
    venue: "City Hall",
    tier: "General Admission",
    admit: 1,
    starts_at: "2026-12-23T12:00:00Z",
    holder: "Sample Guest",
  };
  const sizes = [];
  for (const count of [1, 9]) {
    const bytes = await ticketPdf(
      {
        ...pass,
        name: pass.name.repeat(count),
        venue: pass.venue.repeat(count),
        holder: pass.holder.repeat(count),
      },
      "Q3@ABC$89X",
    );
    const doc = await PDFDocument.load(bytes);
    assert.equal(doc.getPageCount(), 1);
    const page = doc.getPage(0);
    sizes.push(page.getHeight());
    assert.equal(page.getWidth(), 280);
    const fonts = doc.context
      .enumerateIndirectObjects()
      .flatMap(([, o]) =>
        o instanceof PDFDict
          ? [o.get(PDFName.of("BaseFont"))?.toString() || ""]
          : [],
      );
    assert.ok(fonts.some((f) => f.includes("DMSans") && !f.includes("Bold")));
    assert.ok(fonts.some((f) => f.includes("DMSans") && f.includes("Bold")));
  }
  assert.ok(sizes[1] > sizes[0] + 100);
});

test("long direct invoice drafts preserve totals and offer full item text without private fields", async () => {
  const { invoiceMessage } = await import("../client/invoiceMessage");
  const { billAmount } = await import("../shared/model");
  const bill = billAmount(
    Array.from({ length: 100 }, (_, i) => ({
      label: "Item & \n " + (i + 1),
      quantity: 1,
      price: 100,
      tax: 5,
    })),
  );
  const { full, compact } = invoiceMessage("Store", "A1", "Paid", { ...bill });
  assert.match(full, /Item & 100/);
  assert.doesNotMatch(compact, /Item & 100/);
  assert.match(compact, /more items/);
  assert.match(compact, /Total ₹105.00/);
  assert.ok(encodeURIComponent(compact).length < 1800);
});

test("Workspace account limits count active and reserved slots and pause overages", async () => {
  const { googleAllowance } = await import("../shared/workspacePlans");
  const { googleAccounts, googleSenders } =
    await import("../server/googleAccounts");
  const tiers = [
    "Free",
    "Starter",
    "Growth",
    "Professional",
    "Enterprise",
    "Custom",
  ];
  assert.deepEqual(
    tiers.map((p) => googleAllowance(p)),
    [0, 1, 1, 3, 10, null],
  );
  assert.deepEqual(
    tiers.map((p) => googleAllowance(p, 4)),
    [0, 1, 5, 3, 10, null],
  );
  const active = {
    active: true,
    mail: true,
    expires: new Date(Date.now() + 3600000),
  };
  const row = {
    googleAccounts: Array.from({ length: 15 }, (_, i) => ({
      ...active,
      id: String(i),
    })),
  };
  assert.deepEqual(
    tiers.map((plan) => googleSenders(row, { plan }).length),
    [0, 1, 1, 3, 10, 15],
  );
  const list = googleAccounts(
    {
      googleAccounts: [
        { ...active, id: "expired", expires: new Date(0) },
        {
          id: "reserved",
          setup: "pending",
          until: new Date(Date.now() + 60000),
        },
        { ...active, id: "paused" },
      ],
    },
    { plan: "Starter" },
  );
  assert.deepEqual(
    list.map((w) => [w.id, w.allowed]),
    [
      ["reserved", true],
      ["paused", false],
    ],
  );
});
