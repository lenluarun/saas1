import assert from "node:assert/strict";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

test("native directory outages never fall back to website authentication", async () => {
  Object.assign(process.env,{NODE_ENV:"test",QR_SECRET:randomUUID(),
    ADMIN_EMAIL:"admin@example.invalid",ADMIN_PASSWORD:randomUUID()});
  const {app}=await import("../server/index");
  const {connection}=await import("../server/db");
  const site=connection();
  const server=app.listen(0,"127.0.0.1");
  await once(server,"listening");
  const endpoint="http://127.0.0.1:"+(server.address() as any).port+"/api";
  const headers={"X-BM-Client":"native","content-type":"application/json"};
  const login=JSON.stringify({email:process.env.ADMIN_EMAIL,password:process.env.ADMIN_PASSWORD});
  const marker=randomUUID();
  try {
    process.env.NODE_ENV="production";
    const before=await site.db.collection("login_history").countDocuments();
    for (const [db,uri] of [
      ["",""],["lenlu_bm_control",""],["","mongodb://"+marker],
      ["lenlu_bm","mongodb://"+marker],["lenlu_bm_control","invalid-"+marker],
    ]){
      Object.assign(process.env,{BM_CONTROL_DB:db,BM_CONTROL_URI:uri});
      for(const path of ["/native/ready","/login"]){
        const r=await fetch(endpoint+path,{headers,...(path==="/login"?{method:"POST",body:login}:{})});
        assert.equal(r.status,503);
        assert.equal(r.headers.get("retry-after"),"15");
        assert.equal(r.headers.get("set-cookie"),null);
        assert.match(r.headers.get("cache-control")||"",/no-store/);
        assert.ok(!(await r.text()).includes(marker));
      }
    }
    assert.equal(await site.db.collection("login_history").countDocuments(),before);
    assert.equal((await fetch(endpoint+"/mode")).status,200);
  } finally {
    process.env.NODE_ENV="test";
    server.close();
    if(site.db.databaseName.startsWith("lenlu_test_"))await site.db.dropDatabase();
    await site.client.close();
  }
});
