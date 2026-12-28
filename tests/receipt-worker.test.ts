import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { PDFDocument, PDFName, PDFDict } from "pdf-lib";

// Exercise font layout inside workerd with no network, keys or business data.
test("native receipts embed both scripts in the Worker only when requested", async () => {
  const result = await build({
    stdin: {
      contents: `
        import { receiptPdf } from "./server/pdf";
        export default {
          async fetch(request) {
            const sale = {
              id:"test", reference:"01", customer:"தமிழ் नमस्ते",
              items:[{name:"மொழி किताब", qty:1, price:100, tax:0, tax_amount:0, total:100}],
              created_at:"2026-12-28T00:00:00Z", status:"Completed",
              subtotal:100, total:100, discount:0, tax:0, payments:[]
            };
            const shop = {name:"காபி हिन्दी",brand:{}};
            return new Response(await receiptPdf(sale, shop, "", "58mm", new URL(request.url).pathname === "/native"));
          }
        }`,
      resolveDir: process.cwd(),
    },
    platform: "node",
    target: "es2022",
    format: "esm",
    bundle: true,
    write: false,
    banner: {
      js: 'import { createRequire as makeRequire } from "node:module"; const require = makeRequire("/index.js");',
    },
  });
  const worker = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          name: "receipt-test",
          compatibilityDate: "2026-11-01",
          compatibilityFlags: ["nodejs_compat"],
          outboundService: () => new Response(null, { status: 403 }),
          modules: [
            {
              type: "ESModule",
              path: "index.js",
              contents: result.outputFiles[0].text,
            },
          ],
        },
      ],
    }),
  );
  try {
    for (const [route, count] of [
      ["native", 4],
      ["web", 0],
    ] as const) {
      const response = await worker.dispatchFetch(
        "https://example.invalid/" + route,
      );
      assert.equal(response.status, 200);
      const doc = await PDFDocument.load(await response.arrayBuffer());
      const fonts = doc
        .getPage(0)
        .node.Resources()!
        .lookup(PDFName.of("Font"), PDFDict);
      const names = fonts
        .keys()
        .map((key) => key.toString())
        .filter((n) => n.includes("NotoSans"));
      assert.equal(names.length, count);
      if (count) {
        assert.ok(names.some((n) => n.includes("Tamil")));
        assert.ok(names.some((n) => n.includes("Devanagari")));
      }
    }
  } finally {
    await worker.dispose();
  }
});
