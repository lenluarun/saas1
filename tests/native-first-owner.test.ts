// Private enrollment rehearsal only. No service route, live URI or operator credentials.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";

test("rehearse first BM owner enrollment, reset, sign-in and logout on an empty directory",async t=>{
  const uri=process.env.MONGODB_TEST_URI || "mongodb://127.0.0.1:27017/?replicaSet=rs0";
  assert.match(uri,/^mongodb:\/\/127\.0\.0\.1:\d+\/\?replicaSet=[a-zA-Z0-9_-]+$/);
  const directory="lenlu_bm_control_"+randomUUID().replaceAll("-","");
  Object.assign(process.env,{NODE_ENV:"test",ADMIN_EMAIL:"platform@example.invalid",
    ADMIN_PASSWORD:randomUUID(),QR_SECRET:randomUUID(),MONGODB_TEST_URI:uri,
    BM_CONTROL_URI:uri,BM_CONTROL_DB:directory});
  const {app}=await import("../server/index");
  const {connection,transaction,withControl,audit}=await import("../server/db");
  const {createTenant}=await import("../server/seed");
  const {initialize}=await import("../server/schema");
  const {withResetMail}=await import("../server/nativeReset");
  const site=connection(),control=withControl(connection);
  assert.ok(control.control && control.db.databaseName===directory && site.db.databaseName!==directory);
  const email="first-owner@example.invalid";
  let code="", sent=0;
  const jobs:Promise<void>[]=[];
  const mail={
    async configured(){return true;},
    async sendResetCode(to:string,value:string){
      assert.equal(to,email);
      sent++;code=value;return true;
    }
  };
  const service=createServer((req,res)=>withResetMail({mail,waitUntil:p=>jobs.push(p)},()=>app(req,res)));
  service.listen(0,"127.0.0.1");
  await once(service,"listening");
  t.after(async()=>{
    service.close();
    await Promise.allSettled(jobs);
    if(control.db.databaseName===directory)await control.db.dropDatabase();
    if(site.db.databaseName.startsWith("lenlu_test_"))await site.db.dropDatabase();
    await Promise.all([site.client.close(),control.client.close()]);
  });
  const base="http://127.0.0.1:"+(service.address() as {port:number}).port+"/api";
  const call=(path:string,body?:object,cookie="")=>fetch(base+path,{
    method:body?"POST":"GET",headers:{"content-type":"application/json","X-BM-Client":"native",cookie},
    body:body?JSON.stringify(body):undefined
  });
  await initialize(control.db,true);
  assert.equal((await call("/native/ready")).status,409);
  const features={retail:true,events:false,commerce:false};
  await control.db.collection("plans").insertOne({name:"Starter",features});
  const rehearse=()=>withControl(()=>transaction(null,async q=>{
    for(const table of ["staff","tenants","audit"]){
      if((await q.find(table,{},{},"_id",1)).length) throw Error("Directory already in use");
    }
    const [plan]=await q.find("plans",{name:"Starter"});
    if(!plan)throw Error("Missing approved plan");
    // A fixed enrollment audit ID serializes competing first-owner transactions.
    await q.insert("audit",{_id:"initial-private-workspace",tenant_id:"example",id:randomUUID(),
      actor:"test-reviewer",action:"workspace.initializing",subject:"example",created_at:new Date()});
    await createTenant(q,"example","Example business","example","First owner",email,
      randomBytes(48).toString("base64url"));
    await q.change("tenants",{id:"example"},{$set:{plan:plan.name,features:plan.features}});
    await audit(q,"example","test-reviewer","workspace.created","example");
  }));
  const attempts=await Promise.allSettled([rehearse(),rehearse()]);
  assert.equal(attempts.filter(a=>a.status==="fulfilled").length,1);
  await assert.rejects(rehearse(),/already in use/);
  assert.equal(await control.db.collection("staff").countDocuments({role:"owner",agency:false}),1);
  assert.equal(await site.db.collection("staff").countDocuments({email}),0);
  assert.equal(sent,0);
  assert.deepEqual(await (await call("/native/ready")).json(),{storage:"sheets",schema:1});
  assert.equal((await call("/native/auth/forgot",{email})).status,200);
  await Promise.all(jobs);
  assert.equal(sent,1);
  const password=randomUUID();
  assert.equal((await call("/native/auth/reset",{email,code,password})).status,200);
  const login=await call("/login",{email,password});
  assert.equal(login.status,200);
  const cookie=login.headers.get("set-cookie")!.split(";")[0];
  const access=await (await call("/native/manifest",undefined,cookie)).json();
  assert.equal(access.owner,true);
  assert.equal(access.storage,"sheets");
  assert.equal(access.paired,false);
  assert.equal((await call("/logout",{},cookie)).status,200);
  assert.equal((await call("/native/manifest",undefined,cookie)).status,401);
  assert.equal(sent,1);
});
