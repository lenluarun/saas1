// Public sign-in preflight. Do not send passwords or cookies to either directory.
import assert from "node:assert/strict";
import { checkReleaseReady } from "./release-ready.mjs";

const origin = "https://bm.lenlu.me";
async function check(path, expected) {
  const response = await fetch(origin + path, {
    redirect: "error",
    cache: "no-store",
    credentials: "omit",
    signal: AbortSignal.timeout(15000),
  });
  console.log(path, response.status, response.headers.get("content-type"),
    response.headers.get("cf-mitigated") ?? "");
  assert.equal(response.status, expected);
  return response;
}

try {
  await checkReleaseReady();
  console.log("Local and Cloud directories ready");
} catch (error) {
  process.exitCode = 1;
  console.warn("Native edition check failed", error.message);
  console.warn("Private sign-in and private release approval remain unverified.");
}
assert.equal((await (await check("/health/ready", 200)).text()).trim(), "OK");
assert.match((await check("/staff", 200)).headers.get("content-type") ?? "", /text\/html/);
const mode = await (await check("/api/mode", 200)).json();
assert.equal(mode.setup, false);
assert.equal(mode.demo, false);
assert.notEqual(mode.available, false);
await check("/api/data", 401);
console.log("Website ready for staff sign-in. No credentials used.");
