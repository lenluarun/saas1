import assert from "node:assert/strict";
import test from "node:test";
import { checkReleaseReady, checkHostedReadiness } from "./release-ready.mjs";

test("owner setup blocks release without treating it as an outage", async () => {
  await assert.rejects(checkReleaseReady(async () =>
    Response.json({code:"BM_SETUP_REQUIRED"}, {status:409})), /create the first BM workspace/);
});

test("probe uses both native editions without credentials or redirects", async () => {
  const requested = [];
  await checkReleaseReady(async (url, init) => {
    assert.equal(url, "https://bm.lenlu.me/api/native/ready");
    const mode = init.headers["X-BM-Edition"];
    requested.push(mode);
    assert.deepEqual(init.headers, { "X-BM-Client": "native", "X-BM-Edition": mode, Accept: "application/json" });
    assert.equal(init.credentials, "omit");
    assert.equal(init.redirect, "error");
    assert.equal(init.body, undefined);
    return Response.json({ storage: mode, schema: 1 });
  });
  assert.deepEqual(requested, ["local", "cloud"]);
});

test("a healthy Local handshake alone cannot authorize a release", async () => {
  for (const invalid of [
    Response.json({code: "BM_CLOUD_UNAVAILABLE"}, { status: 503 }),
    Response.json({storage: "local", schema: 1}),
    Response.json({storage: "sheets", schema: 1}),
    Response.json({storage: "cloud", schema: "1"}),
  ]) {
    await assert.rejects(checkReleaseReady(async (_url, init) =>
      init.headers["X-BM-Edition"] === "local" ?
        Response.json({storage:"local", schema:1}) : invalid), /cloud/);
  }
});

test("hosted 403 is inconclusive and can never authorize a release", async () => {
  for (const blocked of ["local", "cloud"]) {
    const denied = async (_url, init) => {
      const storage = init.headers["X-BM-Edition"];
      return storage === blocked ? new Response(null, {status:403}) : Response.json({storage,schema:1});
    };
    assert.equal(await checkHostedReadiness(denied), false);
    await assert.rejects(checkReleaseReady(denied), {status:403});
  }
  await assert.rejects(checkHostedReadiness(async () => new Response(null, {status:503})), {status:503});
  assert.equal(await checkHostedReadiness(async (_url, init) =>
    Response.json({storage:init.headers["X-BM-Edition"],schema:1})), true);
});

test("block publication on unavailable or incompatible workspaces", async () => {
  for (const response of [
    new Response(null, { status: 503 }),
    new Response("Sign in"),
    Response.json({ storage: "sheets", schema: 1 }, { status: 302 }),
    Response.json({ storage: "website", schema: 1 }),
    Response.json({ storage: "sheets", schema: 1 }),
    Response.json({ storage: "local", schema: 2 }),
    Response.json({ storage: "local", schema: "1" }),
  ]) {
    await assert.rejects(checkReleaseReady(async () => response));
  }
  await assert.rejects(checkReleaseReady(async () => { throw new Error("Offline"); }), /Offline/);
});
