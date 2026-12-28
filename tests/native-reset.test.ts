import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";

test("BM login, private reset delivery, account isolation and single-use codes", async t => {
  const uri = process.env.MONGODB_TEST_URI || "mongodb://127.0.0.1:27017/?replicaSet=rs0";
  const name = "lenlu_bm_control_" + randomUUID().replaceAll("-", "");
  Object.assign(process.env, {NODE_ENV:"test", MONGODB_TEST_URI:uri, BM_CONTROL_DB:name,
    BM_CONTROL_URI:uri, ADMIN_EMAIL:"platform@example.invalid", ADMIN_PASSWORD:randomUUID(),
    QR_SECRET:randomUUID(), SMTP_URL:"", MAIL_FROM:""});
  const { app } = await import("../server/index");
  const { withResetMail } = await import("../server/nativeReset");
  const { connection, withControl } = await import("../server/db");
  const { initialize } = await import("../server/schema");
  const { hashPassword, checkPassword, protect, digest } = await import("../server/crypto");
  const site = connection(), control = withControl(connection);
  const db = control.db;
  const sent: Array<{email:string;code:string}> = [], work: Promise<void>[] = [];
  let enabled=true, available=true, accepted=true, gate: Promise<void>|undefined;
  const mail = {
    async configured(){return available;},
    async sendResetCode(email:string,code:string){
      sent.push({email,code});
      if (gate) await gate;
      return accepted;
    }
  };
  let testAddress="192.0.2.1";
  const server = createServer((req,res) => {
    Object.defineProperty(req, "ip", {value:testAddress});
    const handle=()=>app(req,res);
    if(enabled) withResetMail({mail,waitUntil:job=>work.push(job)},handle);
    else handle();
  });
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  t.after(async()=>{
    server.close();
    await Promise.allSettled(work);
    if(db.databaseName===name) await db.dropDatabase();
    if(site.db.databaseName.startsWith("lenlu_test_")) await site.db.dropDatabase();
    await Promise.all([site.client.close(),control.client.close()]);
  });
  const endpoint="http://127.0.0.1:"+(server.address() as {port:number}).port+"/api";
  async function call(path:string,body?:object,native=true,cookie=""){
    const response=await fetch(endpoint+path,{
      method:body?"POST":"GET",headers:{cookie,"content-type":"application/json",...(native?{"X-BM-Client":"native"}:{})},
      body:body?JSON.stringify(body):undefined
    });
    assert.match(response.headers.get("cache-control")||"",/no-store/);
    return { status:response.status, cookie:response.headers.get("set-cookie")?.split(";")[0], value:await response.json() };
  }
  const email="owner@example.invalid", password=randomUUID(), next=randomUUID();
  const forgot=(email:string)=>call("/native/auth/forgot",{email});
  const reset=(email:string,code:string,password:string)=>call("/native/auth/reset",{email,code,password});
  const login=(password:string)=>call("/login",{email,password});
  const settled=async()=>{await Promise.all(work.splice(0));};
  const staff=db.collection("staff"),resets=db.collection("password_resets");
  await initialize(db);
  assert.equal((await login(password)).value.code,"BM_SETUP_REQUIRED");
  assert.equal((await forgot(email)).status,409);
  assert.equal((await call("/native/auth/forgot",{email},false)).status,503);
  assert.equal(sent.length,0);
  await db.collection("tenants").insertOne({id:"shop",name:"Shop",slug:"shop",brand:{},status:"active",plan:"Starter",features:{retail:true}});
  const initial=await hashPassword(password);
  const user={tenant_id:"shop",name:"Owner",id:"owner",role:"owner",email:"Owner@example.invalid",password:initial};
  await staff.insertMany([user,{...user,id:"disabled",email:"disabled@example.invalid",disabled:true},
    {...user,id:"agency",email:"agency@example.invalid",agency:true},
    {...user,id:"test",email:"test@example.invalid"},{...user,id:"other",email:"other@example.invalid"}]);
  await site.db.collection("staff").insertOne({...user,_id:undefined,email});
  const before=await login(password);
  assert.equal(before.status,200);
  assert.ok(before.cookie);
  assert.equal((await call("/native/manifest",undefined,true,before.cookie)).status,200);
  enabled=false;
  assert.equal((await call("/auth/forgot",{email})).status,503);
  enabled=true;available=false;
  assert.equal((await forgot(email)).status,503);
  available=true;
  assert.equal((await call("/auth/forgot",{email},false)).status,503);
  const successful=await forgot(" OWNER@example.invalid ");
  assert.equal(successful.status,200);
  assert.deepEqual(successful.value,{ok:true});
  assert.equal(successful.cookie,undefined);
  for(const other of ["missing","agency","disabled"])
    assert.deepEqual(await forgot(other+"@example.invalid"),successful);
  await settled();
  assert.equal(sent.length,1);
  assert.equal(sent[0].email,user.email);
  const first=sent[0].code;
  assert.match(first,/^[0-9]{8}$/);
  assert.equal(await resets.countDocuments({active:true}),1);
  const stored=await resets.findOne({});
  assert.equal(stored?.code,undefined);
  assert.notEqual(stored?.hash,first);
  assert.equal((await reset("other@example.invalid",first,next)).status,400);
  assert.equal((await reset(email,first,"short")).status,400);
  const results=await Promise.all([reset(email,first,next),reset(email,first,next)]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,400]);
  for (const result of results) assert.equal(result.cookie,undefined);
  assert.equal(await resets.countDocuments({}),0);
  assert.equal((await call("/native/manifest",undefined,true,before.cookie)).status,401);
  assert.equal((await login(password)).status,401);
  assert.equal((await login(next)).status,200);
  assert.equal((await forgot(email)).status,429);
  assert.equal((await site.db.collection("staff").findOne({email}))?.password,initial);
  assert.equal(await site.db.collection("password_resets").countDocuments(),0);
  assert.equal((await call("/auth/reset",{email,code:first,password:next})).status,400);

  const other="other@example.invalid";
  accepted=false;
  await forgot(other);await settled();
  assert.equal(await resets.countDocuments({}),0);
  accepted=true;
  let release!:()=>void;
  gate=new Promise<void>(r=>{release=r;});
  await forgot(other);
  for(let i=0;i<60 && sent.length<3;i++) await new Promise(r=>setTimeout(r,15));
  assert.equal(sent.length,3);
  const delayed=sent[2].code;
  assert.equal((await reset(other,delayed,next)).status,400);
  gate=undefined;
  await forgot(other);await work.at(-1);
  release();await settled();
  assert.equal((await reset(other,delayed,next)).status,400);
  await resets.updateOne({email:other},{$set:{expires:new Date(0)}});
  assert.equal((await reset(other,sent[3].code,next)).status,400);
  assert.ok(await checkPassword(password,(await staff.findOne({email:other}))!.password));

  const another="test@example.invalid";
  assert.equal((await forgot(another)).status,429); // per-address limit across accounts
  testAddress="192.0.2.2";
  await staff.updateOne({email:another},{$set:{factor:protect("JBSWY3DPEHPK3PXP"),recovery:[digest(randomUUID())]}});
  assert.equal((await call("/auth/forgot",{email:another})).status,200);await settled();
  assert.equal((await reset(another,sent[4].code,next)).status,200);
  const mfa=await call("/login",{email:another,password:next});
  assert.equal(mfa.status,401);
  assert.match(mfa.value.error,/authenticator/);
  assert.equal((await staff.findOne({email:another}))?.recovery.length,1);
});
