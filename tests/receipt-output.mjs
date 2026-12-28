// Opt-in print inspection. Run with Node, tsx and Python 3 with PyMuPDF.
// No network, database, printer, credentials or saved customer data.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import jsQR from "jsqr";
import { receiptPdf, renderPdf } from "../server/pdf.ts";
import { defaultFields } from "../shared/invoice.ts";

// Inspect final PDF coordinates and rasterize each QR at its printed size.
// Extracting the source PNG alone would miss clipped or overprinted codes.
const inspect = `
import base64, json, sys, pymupdf as pdf
doc = pdf.open(stream=sys.stdin.buffer.read(), filetype="pdf")
codes, text, sizes = [], [], []
for page in doc:
    sizes.append(list(page.rect)[2:])
    words = page.get_text("words", clip=pdf.INFINITE_RECT())
    text.extend(w[4] for w in words)
    boxes = [pdf.Rect(*w[:4]) for w in words]
    for box in boxes:
        if not page.rect.contains(box):
            raise ValueError(("clipped text", page.number, box))
    for image in page.get_image_info():
        rect = pdf.Rect(image['bbox'])
        if not page.rect.contains(rect) or any(rect.intersects(b) for b in boxes):
            raise ValueError(("overlap or clipped image", page.number, rect))
        pixels = page.get_pixmap(dpi=203, clip=rect, colorspace=pdf.csGRAY)
        codes.append([pixels.width, pixels.height, base64.b64encode(pixels.samples).decode()])
print(json.dumps(dict(sizes=sizes, text=' '.join(text), codes=codes)))
`;

const url = "https://example.invalid/receipt/synthetic-001";
const created_at = "2026-12-27T08:00:00.000Z";
const seller = {
  name: "Café Test காபி हिन्दी",
  brand: {
    taxSystem: "GST (intra-state)",
    invoice: {
      fields: [...defaultFields(), { key: "custom", label: "Desk seven" }],
    },
  },
};
const items = Array.from({ length: 96 }, (_, i) => ({
  product_id: String(i),
  name:
    "SKU" +
    String(i).padStart(3, "0") +
    " Crème brûlée · café molido con azúcar " +
    "espresso ".repeat(8) +
    (i === 0 ? "நன்றி किताब कॉफ़ी மொழி" : ""),
  hsn: "0901",
  qty: 1,
  price: 1000,
  regular: 1200,
  tax: 500,
  total: 945,
  discount: 100,
  coupon_discount: 100,
  tax_amount: 45,
}));
const sale = {
  items,
  id: "sample",
  reference: "SAMPLE-001",
  customer: "Desk தமிழ் नमस्ते",
  cashier: "Till",
  created_at,
  status: "Completed",
  channel: "Retail POS",
  coupon: "SAVE",
  subtotal: 96000,
  discount: 9600,
  tax: 4320,
  total: 90720,
  payments: [
    { method: "Cash", amount: 40000 },
    { method: "Card", amount: 50720 },
  ],
  refundTotal: 945,
  credits: [
    {
      reference: "CN-1",
      created_at,
      items: [{ product_id: "0", qty: 1, total: 945 }],
      discount: 100,
      tax: 45,
      total: 945,
      payments: [{ method: "Cash", amount: 945 }],
    },
  ],
};

for (const width of ["A4", "58mm", "80mm"]) {
  const input = await receiptPdf(sale, seller, url, width, true);
  const { sizes, text, codes } = JSON.parse(
    execFileSync("python3", ["-c", inspect], { input }),
  );
  for (const [w, h] of sizes) {
    if (width === "A4") assert.deepEqual([w, h], [595, 842]);
    else {
      assert.ok(Math.abs(w - (parseInt(width) * 72) / 25.4) < 0.01);
      assert.ok(h > 0 && h <= 13500);
    }
  }
  if (width === "A4") assert.ok(sizes.length > 1);
  assert.deepEqual(
    text.match(/SKU\d{3}/g),
    [...items, items[0]].map((i) => i.name.slice(0, 6)),
  );
  for (const expected of [
    "Crème brûlée",
    "தமிழ்",
    "காபி",
    "हिन्दी",
    "नमस्ते",
    "நன்றி",
    "किताब",
    "कॉफ़ी",
    "மொழி",
    "Desk seven",
    "SAVE",
    "₹-96.00",
    "₹-192.00",
    "₹907.20",
    "₹43.20",
    "CGST",
    "SGST",
    "21.60",
    "Cash",
    "₹400.00",
    "Card",
    "₹507.20",
    "CN-1",
    "₹897.75",
  ])
    assert.ok(text.includes(expected), width + " missing " + expected);
  assert.equal(codes.length, 1);
  const [[w, h, base64]] = codes;
  const rgba = new Uint8ClampedArray(w * h * 4);
  Buffer.from(base64, "base64").forEach((v, i) =>
    rgba.set([v, v, v, 255], i * 4),
  );
  assert.equal(jsQR(rgba, w, h)?.data, url);
  console.log(width, sizes.length, "pages passed including a 203 dpi QR scan");
}

// The native manual bill uses a separate A4 renderer. Exercise a single
// script in a single weight and wrap a long name at a grapheme boundary.
for (const [name, note] of [
  ["மொழி".repeat(34), "Paid"],
  ["Tea", "धन्यवाद"],
  ["किताब", "நன்றி"],
]) {
  const input = await renderPdf(
    { ...sale, customer: "Test", items: [{ ...items[0], name }] },
    { ...seller, name: "Test" },
    created_at,
    "Paid",
    "",
    "",
    note,
    true,
  );
  const { text, sizes } = JSON.parse(
    execFileSync("python3", ["-c", inspect], { input }),
  );
  assert.deepEqual(sizes, [[595, 842]]);
  // Prices share a line with the first chunk of the product name.
  assert.equal(
    text.match(/[\u0b80-\u0bff\u0900-\u097f]/gu)?.join(""),
    (name + note).replace(/[a-z]/gi, ""),
  );
  assert.ok(text.includes(note), "missing manual note");
}
console.log("Manual bill script and wrapping checks passed");
