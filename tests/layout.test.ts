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
