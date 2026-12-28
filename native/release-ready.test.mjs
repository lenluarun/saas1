import assert from "node:assert/strict";
import test from "node:test";
import { checkReleaseReady } from "./release-ready.mjs";

test("probe uses the native endpoint without credentials or redirects", async () => {
  await checkReleaseReady(async (url, init) => {
    assert.equal(url, "https://bm.lenlu.me/api/native/ready");
    assert.deepEqual(init.headers, { "X-BM-Client": "native", Accept: "application/json" });
    assert.equal(init.credentials, "omit");
    assert.equal(init.redirect, "error");
    assert.equal(init.body, undefined);
    return Response.json({ storage: "sheets", schema: 1 });
  });
});

test("block publication on unavailable or incompatible workspaces", async () => {
  for (const response of [
    new Response(null, { status: 503 }),
    new Response("Sign in"),
    Response.json({ storage: "sheets", schema: 1 }, { status: 302 }),
    Response.json({ storage: "website", schema: 1 }),
    Response.json({ storage: "sheets", schema: 2 }),
    Response.json({ storage: "sheets", schema: "1" }),
  ]) {
    await assert.rejects(checkReleaseReady(async () => response));
  }
  await assert.rejects(checkReleaseReady(async () => { throw new Error("Offline"); }), /Offline/);
});

test("distinguish missing owner setup from an invalid staff password", async () => {
  await assert.rejects(
    checkReleaseReady(async () => Response.json({ code: "BM_SETUP_REQUIRED" }, { status: 409 })),
    /OGD owner must create the first BM workspace/,
  );
});
