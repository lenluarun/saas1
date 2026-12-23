import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { build } from "esbuild";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";

// workerd requires a Buffer when cipher.update has no explicit encoding.
// Node alone accepts a string, so the Node integration tests can't catch this.
test("Cloudflare Worker issues and reads POS, invoice and ticket tokens and provider settings", async (t) => {
  const { outputFiles } = await build({
    stdin: {
      contents: `
   import {seal,open,protect,reveal} from "./server/crypto";
   export default {async fetch(request){
     const {passes,settings}=await request.json();
     return Response.json({
       passes: passes.map(pass=>open(seal(pass),pass.p)),
       settings:reveal(protect(settings))
     });
   }};
  `,
      resolveDir: process.cwd(),
    },
    platform: "node",
    format: "esm",
    bundle: true,
    write: false,
    plugins: [
      {
        name: "omit-database",
        setup(builder) {
          builder.onResolve({ filter: /^\.\/db$/ }, () => ({
            path: "db",
            namespace: "test",
          }));
          builder.onLoad({ filter: /.*/, namespace: "test" }, () => ({
            contents: "export const dataDir='unused'",
          }));
        },
      },
    ],
  });
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          name: "lenlu-test",
          compatibilityDate: "2026-11-01",
          compatibilityFlags: ["nodejs_compat"],
          bindings: { QR_SECRET: randomBytes(48).toString("hex") },
          modules: [
            {
              type: "ESModule",
              path: "index.js",
              contents: outputFiles[0].text,
            },
          ],
        },
      ],
    }),
  );
  t.after(() => mf.dispose());
  const payload = {
    passes: ["receipt", "bill", "entry", "loyalty", "order"].map((p) => ({
      p,
      t: "दुकान",
      id: "abc",
      exp: Date.now() + 60000,
    })),
    settings: JSON.stringify({ tenant: "दुकान", name: "Store ₹" }),
  };
  const response = await mf.dispatchFetch("https://example.invalid/", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), payload);
});
