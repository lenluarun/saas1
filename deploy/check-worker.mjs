// Inspect declarations only. This check never needs access to Worker secrets.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const file = ".cloudflare/output/v1/workers/default/worker.config.json";
const { env, name } = JSON.parse(await readFile(file, "utf8"));
assert.equal(name, "lenlu-bm");
assert.equal(env?.NODE_ENV?.value, "production");
assert.equal(env?.EDGE_LOCAL?.value, "0");
assert.equal(env?.BM_CONTROL_DB?.value, "lenlu_bm_control");
assert.notEqual(env.BM_CONTROL_DB.value, env.MONGODB_DB?.value);
const required = ["MONGODB_URI", "QR_SECRET", "BM_CONTROL_URI"];
if (process.env.SPLIT_ATLAS_SECRET !== "0") required.push("ATLAS_PASSWORD");
for (const key of required) {
  assert.ok(
    env[key]?.type === "secret" && !("value" in env[key]),
    `Missing or unsafe Worker secret declaration for ${key}`,
  );
}
console.log("Production Worker secret declarations checked.");
