import assert from "node:assert/strict";
import test from "node:test";

test("native release versions carry at 9 and remain stable across retries",async()=>{
  const source = "../native/version.mjs";
  const { releaseVersion } = await import(source);
  for (const [n,version] of [[1,"1.0.1"],[9,"1.0.9"],[10,"1.1.0"],[99,"1.9.9"],[100,"2.0.0"],[900,"10.0.0"]] as const){
    assert.equal(releaseVersion(n),version);
    assert.equal(releaseVersion(n),version);
  }
  for(const n of [0,-1,1.1,NaN,2100000000])assert.throws(()=>releaseVersion(n));
});
