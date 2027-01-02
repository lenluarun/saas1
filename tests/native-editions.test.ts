import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { randomUUID } from "node:crypto";

test("native editions isolate business storage, rotate grants and honor revocation", async t => {
  const uri = process.env.MONGODB_TEST_URI || "mongodb://127.0.0.1:27017/?replicaSet=rs0";
  assert.match(uri,/^mongodb:\/\/127\.0\.0\.1:/);
  const suffix = randomUUID().replaceAll("-","");
  const controlName = "lenlu_bm_control_"+suffix, cloudName = "lenlu_bm_cloud_"+suffix;
  Object.assign(process.env,{NODE_ENV:"test",MONGODB_TEST_URI:uri,BM_CONTROL_URI:uri,
    BM_CONTROL_DB:controlName,ADMIN_EMAIL:"admin@example.invalid",ADMIN_PASSWORD:randomUUID(),QR_SECRET:randomUUID()});
  delete process.env.BM_CLOUD_DB;
  const {app}=await import("../server/index");
  const {connection,withControl}=await import("../server/db");
  const {initialize}=await import("../server/schema");
  const {hashPassword,digest}=await import("../server/crypto");
  const {openCloud}=await import("../server/nativeEdition");
  const control=withControl(connection), site=connection(), db=control.db, cloud=control.client.db(cloudName);
  await initialize(db);
  const server=app.listen(0,"127.0.0.1");
  await once(server,"listening");
  t.after(async()=>{
    server.close();
    if(db.databaseName===controlName)await db.dropDatabase();
    if(cloud.databaseName===cloudName)await cloud.dropDatabase();
    if(site.db.databaseName.startsWith("lenlu_test_"))await site.db.dropDatabase();
    await Promise.all([control.client.close(),site.client.close()]);
  });
  const email="bm@example.invalid", password=randomUUID();
  await db.collection("tenants").insertOne({id:"shop",slug:"shop",name:"Shop",brand:{},status:"active",plan:"Starter",features:{retail:true}});
  await db.collection("staff").insertOne({id:"owner",email,name:"Owner",role:"owner",tenant_id:"shop",password:await hashPassword(password)});
  async function api(mode:string,path:string,body?:object,cookie=""){
    const res=await fetch("http://127.0.0.1:"+(server.address() as {port:number}).port+"/api"+path,{
      headers:{"X-BM-Client":"native","X-BM-Edition":mode,cookie,"Content-Type":"application/json"},
      method:body?"POST":"GET",body:body?JSON.stringify(body):undefined});
    return {status:res.status,body:await res.json(),cookie:res.headers.get("set-cookie")?.split(";")[0]};
  }
  assert.equal((await api("cloud","/native/ready")).status,503);
  process.env.BM_CLOUD_DB=cloudName;
  // Simulate an Atlas account with directory access but no Cloud role.
  // The directory and legacy Sheets clients must stay usable in this case.
  const {Collection} = await import("mongodb");
  const original = Collection.prototype.findOne;
  const probes: unknown[] = [];
  const denied = t.mock.method(Collection.prototype,"findOne",function(this: InstanceType<typeof Collection>, ...args: unknown[]) {
    if (this.dbName !== cloudName) return Reflect.apply(original,this,args);
    probes.push([this.collectionName,args[0]]);
    throw Error("private database error");
  });
  try {
    const down = await api("cloud","/native/ready");
    assert.equal(down.status,503);
    assert.equal(down.body.code,"BM_CLOUD_UNAVAILABLE");
    assert.ok(!JSON.stringify(down.body).includes("private database error"));
    assert.equal((await api("local","/native/ready")).body.storage,"local");
    assert.equal((await api("","/native/ready")).body.storage,"sheets");
    assert.deepEqual(probes,[["workspaces",{_id:{$in:[]}}]]);
  } finally {
    denied.mock.restore();
  }
  assert.equal((await api("cloud","/native/ready")).status,200);
  assert.equal(await cloud.listCollections().hasNext(),false);
  // A suspension is an access decision even when this is the only business.
  await db.collection("tenants").updateOne({id:"shop"},{$set:{status:"suspended"}});
  for (const mode of ["local","cloud",""]) {
    const check=await api(mode,"/native/ready");
    assert.equal(check.status,200);
    assert.deepEqual(check.body,{storage:mode || "sheets",schema:1});
    assert.equal((await api(mode,"/login",{email,password:randomUUID()})).status,401);
    const denied=await api(mode,"/login",{email,password,remember:true,renew:true});
    assert.equal(denied.status,403);
    assert.deepEqual(denied.body,{error:"This business is suspended. Contact your workspace owner or Lenlu support."});
    assert.equal(denied.cookie,undefined);
  }
  assert.equal(await db.collection("sessions").countDocuments(),0);
  await db.collection("tenants").updateOne({id:"shop"},{$set:{status:"active"}});
  for(const mode of ["local","cloud"]) {
    assert.equal((await api(mode,"/native/ready")).body.storage,mode);
    const login=await api(mode,"/login",{email,password,remember:true});
    assert.equal(login.status,200);
    assert.match(login.body.resume,/^[a-f0-9]{64}$/);
    const manifest=await api(mode,"/native/manifest",undefined,login.cookie);
    assert.equal(manifest.body.storage,mode);
    assert.equal((await api(mode==="local"?"cloud":"local","/native/manifest",undefined,login.cookie)).status,401);
    assert.equal((await api(mode,"/data",undefined,login.cookie)).status,mode==="local"?403:200);
    if(mode==="local")for(const path of ["/action/product","/studio/bills","/native/sheets","/settings","/native/quote","/native/request"])
      assert.equal((await api(mode,path,{value:"never sent by client"},login.cookie)).status,403);
    const rows = db.collection("sessions");
    const filter = {resumeHash:digest(login.body.resume)};
    assert.equal(await rows.countDocuments(filter),1);
    await rows.updateOne(filter,{$set:{accessUntil:new Date(0)}});
    assert.equal((await api(mode,"/native/manifest",undefined,login.cookie)).status,401);
    const resume=()=>api(mode,"/native/resume",{resume:login.body.resume});
    const pair=await Promise.all([resume(),resume()]);
    assert.deepEqual(pair.map(r=>r.status).sort(),[200,401]);
    const next=pair.find(r=>r.status===200)!;
    assert.notEqual(next.cookie,login.cookie);
    assert.notEqual(next.body.resume,login.body.resume);
    assert.equal((await api(mode,"/native/manifest",undefined,next.cookie)).status,200);
    await api(mode,"/logout",{logout:true},next.cookie);
    assert.equal((await api(mode,"/native/resume",{resume:next.body.resume})).status,401);
    const ordinary=await api(mode,"/login",{email,password,remember:false});
    assert.equal(ordinary.body.resume,undefined);
  }
  const access=await api("local","/login",{email,password,remember:true});
  await db.collection("tenants").updateOne({id:"shop"},{$set:{expires:new Date(0)}});
  assert.equal((await api("local","/native/resume",{resume:access.body.resume})).status,403);
  await withControl(async()=>{
    const first=await openCloud("shop"), stale=await openCloud("shop");
    for(const store of [first,stale]) await store.collection("products").insertOne({id:"one",tenant_id:"shop",sku:"a",name:"sensitive-item",barcode:"1",stock:2});
    await first.publish();
    await assert.rejects(stale.publish());
    const other=await openCloud("different");
    assert.equal((await other.collection("products").find({}).toArray()).length,0);
    const reloaded=await openCloud("shop");
    assert.equal((await reloaded.collection("products").find({}).toArray())[0].name,"sensitive-item");
    assert.ok(!JSON.stringify(await cloud.collection("workspaces").findOne({})).includes("sensitive-item"));
    assert.equal(await db.collection("products").countDocuments({}),0);
  });
});
