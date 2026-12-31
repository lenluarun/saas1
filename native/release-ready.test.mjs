import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { checkReleaseReady, verifyOnDevice } from "./release-ready.mjs";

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

test("release device blocks a denied edition before starting any remote work", async () => {
  const calls = [];
  const run = (bin, args) => {
    calls.push([bin, ...args]);
    if (args[0] === "status") return "";
    return "a".repeat(40);
  };
  for (const blocked of ["local","cloud"]) {
    const denied = async (_, init) => {
      const storage = init.headers["X-BM-Edition"];
      return storage === blocked ? new Response(null,{status:403}) : Response.json({storage,schema:1});
    };
    await assert.rejects(verifyOnDevice(true,denied,run,{}),{status:403});
  }
  assert.ok(!calls.some(([bin])=>bin==="gh"));
});

test("only an explicit request for verified main can stage unsigned packages", async () => {
  const calls = [];
  const ok = async (_, init) => Response.json({storage:init.headers["X-BM-Edition"],schema:1});
  const run = (bin,args) => {
    calls.push([bin, ...args]);
    return args[0] === "status" ? "" : "a".repeat(40);
  };
  await verifyOnDevice(false,ok,run,{});
  assert.deepEqual(calls,[]);
  await assert.rejects(verifyOnDevice(true,ok,()=> "dirty",{}),/clean/);
  await assert.rejects(verifyOnDevice(true,ok,(bin,args)=>bin==="gh"?"b".repeat(40):run(bin,args),{}),/same revision/);
  await verifyOnDevice(true,ok,run,{});
  assert.deepEqual(calls.filter(([,cmd])=>cmd==="workflow"),[["gh","workflow","run","native-release.yml",
    "--repo","lenluarun/saas1","--ref","main","-f","stage_unsigned=true"]]);
});

test("hosted verification does not probe or publish to production", async () => {
  const workflow = readFileSync(new URL("../.github/workflows/native-release.yml",import.meta.url),"utf8");
  assert.doesNotMatch(workflow,/checkHostedReadiness|\/api\/native\/ready|contents: write|gh release (create|upload|edit)/);
  assert.doesNotMatch(workflow.split("\n").filter(line=>!line.includes("GITHUB_STEP_SUMMARY")).join("\n"),/node native\/release-ready\.mjs/);
  let sent = false;
  await assert.rejects(verifyOnDevice(false,async()=>{sent=true;},null,{GITHUB_ACTIONS:"true"}),/release device/);
  assert.equal(sent,false);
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
