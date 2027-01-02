// Real Qt forms. Windows uses its OS vault, other test builds use the harness keyring. Loopback only.
import {randomBytes,randomUUID} from "node:crypto";
import {once} from "node:events";
import {spawn} from "node:child_process";
import {createServer} from "node:http";
import {resolve} from "node:path";
import {readdirSync,readFileSync,mkdtempSync,mkdirSync,unlinkSync} from "node:fs";
import assert from "node:assert/strict";
import {PDFDocument} from "pdf-lib";
const [mode,exe]=process.argv.slice(2);
assert.ok(["local","cloud"].includes(mode));
const uri=process.env.MONGODB_TEST_URI;
assert.match(uri||"",/^mongodb:\/\/127\.0\.0\.1:/);
const suffix=randomUUID().replaceAll("-","");
const name="lenlu_bm_control_"+suffix, remote="lenlu_bm_cloud_"+suffix;
Object.assign(process.env,{NODE_ENV:"test",BM_CONTROL_URI:uri,BM_CONTROL_DB:name,BM_CLOUD_DB:remote,
  ADMIN_EMAIL:"admin@example.invalid",ADMIN_PASSWORD:randomUUID(),QR_SECRET:randomUUID()});
const {app}=await import("../server/index");
const {connection,withControl,transaction}=await import("../server/db");
const {initialize}=await import("../server/schema");
const {createTenant}=await import("../server/seed");
const {hashPassword}=await import("../server/crypto");
const control=withControl(connection),site=connection(),db=control.db,cloud=control.client.db(remote);
const password=randomUUID(), email="owner@example.invalid";
const routes:string[]=[];
let probes=0, logins=0, omittedClock=false;
// A valid expiry with an absent clock sample used to arm a 1 ms timer.
// Only the disposable server's first manifest omits the clock.
app.set("json replacer",(key:string,value:unknown)=>{
  if(key==="now"&&!omittedClock){omittedClock=true;return undefined;}
  return value;
});
const server=createServer((req,res)=>{
  assert.equal(req.headers["x-bm-edition"],mode);
  const path=req.url||"";
  if(mode==="local")assert.match(path,/^\/api\/(?:login|logout|native\/(?:ready|manifest|resume|(?:packages|resources)\/[a-z]+))$/);
  if(path==="/api/native/ready"){
    assert.equal(req.method,"GET");
    assert.equal(req.headers.cookie,undefined);
    assert.equal(req.headers.authorization,undefined);
    if(++probes===1){
      res.writeHead(503,{"Content-Type":"application/json","Cache-Control":"no-store"});
      res.end(JSON.stringify(mode==="cloud"?{code:"BM_CLOUD_UNAVAILABLE"}:{error:"Temporary outage"}));
      return;
    }
  }
  if(path==="/api/login"){
    assert.ok(probes>=3,"Failed readiness and manual checks must not send credentials");
    logins++;
  }
  routes.push(path);app(req,res);
});
server.listen(37127,"127.0.0.1");
await once(server,"listening");
try{
  await initialize(db,true);
  await withControl(()=>transaction(null,q=>createTenant(q,"shop",mode==="local"?"Directory shop":"Example shop","shop","Owner",email,password)));
  await db.collection("staff").updateOne({email},{$set:{password:await hashPassword(password)}});
  await db.collection("tenants").updateOne({id:"shop"},{$set:{plan:"Starter",expires:new Date(Date.now()+365*86400000),features:{retail:true,commerce:false,events:false}}});
  mkdirSync(".data",{recursive:true});
  const cwd=mkdtempSync(resolve(".data/edition-"+mode+"-"));
  const wrappingKey=randomBytes(32).toString("hex");
  console.log("Testing",mode,cwd);
  const staffPassword=await hashPassword(password);
  for(const phase of [1,2,3,4,5]){
    if(phase===5)await withControl(()=>transaction(null,q=>q.insert("staff",{
      tenant_id:"shop",id:"cashier",name:"Test cashier",role:"cashier",
      email:"staff@example.invalid",password:staffPassword
    })));
    if(phase===3&&mode==="local"){
      const update=await db.collection("tenants").updateOne({id:"shop"},
        {$set:{plan:"Enterprise",status:"active",expires:null,features:{retail:true,commerce:true,events:true}}});
      assert.equal(update.matchedCount,1);
    }
    if(phase===4&&mode==="local")
      await db.collection("tenants").updateOne({id:"shop"},{$set:{expires:new Date(Date.now()+45*86400000)}});
    const first=routes.length;
    const child=spawn(resolve(exe),[],{cwd,windowsHide:true,stdio:"inherit",env:{...process.env,
      BM_TEST_WRAPPING_KEY:wrappingKey,
      QT_FORCE_STDERR_LOGGING:"1",QT_LOGGING_TO_CONSOLE:"1",QT_QPA_PLATFORM:"offscreen",BM_TEST_EDITION:String(phase),BM_TEST_PASSWORD:password}});
    const [code]=await once(child,"exit");
    console.log("Phase",phase,code,routes.slice(-8));
    assert.equal(code,0);
    // Login, setup, three dashboard checks, one editor poll, one renewal
    // and no manifest reload for an ordinary product save.
    if(phase===1){
      assert.ok(omittedClock);
      assert.equal(routes.slice(first).filter(p=>p==="/api/native/manifest").length,
        7,"Unexpected workspace check after sign-in");
    }
    if(phase===3)assert.equal(await db.collection("sessions").countDocuments({}),0);
    if(phase===4)assert.equal(routes.slice(first).filter(p=>p==="/api/native/manifest").length,1);
    assert.equal(logins,phase>=3?phase-1:1);
    const member=await db.collection("staff").findOne({id:phase===5?"cashier":"owner"});
    assert.ok(member?.last_login instanceof Date);
    if(process.platform==="win32"){
      assert.equal(member.last_login_app.platform,"Windows");
      assert.equal(member.last_login_app.edition,mode);
      assert.match(member.last_login_app.version,/^\d+\.\d+\.\d+$/);
    }else assert.equal(member.last_login_app,null);
    const outbox=resolve(cwd,"outbox");
    const records=readdirSync(outbox,{recursive:true}).map(String).filter(f=>f.endsWith(".bm"));
    const devices=records.filter(f=>/(^|[\\/])device-/.test(f));
    const snapshots=records.filter(f=>/(^|[\\/])workspace-/.test(f));
    const vaults=records.filter(f=>/(^|[\\/])vault-/.test(f));
    assert.equal(vaults.length,process.platform!=="win32"&&phase<=2?1:0);
    assert.equal(devices.length,mode==="local"?1:0);
    assert.equal(snapshots.length,phase===1?1:0,"Logout must clear the remembered snapshot");
    assert.equal(records.length,devices.length+snapshots.length+vaults.length);
    for(const f of records){
      const content=readFileSync(resolve(outbox,f));
      assert.equal(content.subarray(0,4).toString(),"BM01");
      for (const value of [password,email,"Synthetic buyer","Private sample","TEST01"]) {
        assert.ok(!content.includes(value),"Private data visible in workspace storage");
      }
    }
    if(phase===2)for(const f of vaults)unlinkSync(resolve(outbox,f));
  }
  assert.equal(routes.filter(path=>path==="/api/login").length,4);
  assert.equal(routes.filter(path=>path==="/api/native/resume").length,2);
  assert.equal(await cloud.collection("workspaces").countDocuments({}),mode==="local"?0:1);
  const sample=JSON.parse(readFileSync(resolve(cwd,"test-sheet-request.json"),"utf8"));
  assert.equal(sample.edition,mode);
  assert.equal(sample.kind,"Inventory");
  assert.equal(sample.rows[1][0],"Private sample");
  assert.ok(!JSON.stringify(sample).includes(password));
  assert.equal(routes.filter(p=>p==="/api/native/quote").length,mode==="cloud"?2:0);
  assert.equal(routes.filter(p=>p==="/api/team/invite").length,mode==="cloud"?1:0);
  const invitation=await db.collection("invites").findOne({email:"invite-test@example.invalid"});
  if(mode==="cloud"){
    assert.ok(invitation && invitation.role==="cashier" && invitation.department==="grocery");
    assert.equal(invitation.tenant_id,"shop");
    assert.equal(invitation.used,false);
    assert.equal(invitation.token,undefined);
    assert.match(invitation.hash,/^[a-f0-9]{64}$/);
  }else assert.equal(invitation,null);
  assert.equal(routes.filter(p=>p==="/api/action/sale").length,mode==="cloud"?2:0);
  const files=readdirSync(cwd);
  for(const kind of ["basic","detailed"]){
    const exports=files.filter(f=>f.startsWith("Lenlu-products-"+kind+"-")&&f.endsWith(".json"));
    assert.equal(exports.length,1);
    assert.deepEqual(readFileSync(resolve(cwd,exports[0])),readFileSync(resolve("native/samples/products-"+kind+".json")));
  }
  const inventory=files.filter(f=>f.endsWith(".xlsx"));
  assert.equal(inventory.length,1);
  assert.equal(readFileSync(resolve(cwd,inventory[0])).subarray(0,2).toString(),"PK");
  assert.equal(files.filter(f=>f.endsWith(".pdf")).length,9);
  assert.equal(files.filter(f=>f.endsWith(".csv")).length,4);
  for(const paper of ["58mm","80mm","A4"])
    assert.equal(files.filter(f=>f.includes("-"+paper+"-")&&f.endsWith(".pdf")).length,3);
  for(const f of files){
    if(f.endsWith(".pdf")){
      const bytes=readFileSync(resolve(cwd,f));
      assert.equal(bytes.subarray(0,5).toString(),"%PDF-");
      const pdf=await PDFDocument.load(bytes);
      assert.equal(pdf.getPageCount(),1,"Single item bill unexpectedly split across pages in "+f);
      const {width,height}=pdf.getPage(0).getSize();
      const mm=f.includes("-58mm-")?58:f.includes("-80mm-")?80:210;
      assert.ok(Math.abs(width*25.4/72-mm)<0.25);
      assert.ok(Math.abs(height*25.4/72-(mm===210?297:210))<0.25);
    }
    if(f.endsWith(".csv")){
      const text=readFileSync(resolve(cwd,f),"utf8");
      if(f.includes("-inventory-")){
        assert.ok(text.includes('"Private sample","TEST01","7891234567890","General","ea","10.00","'+
          (mode==="local"?"3":"5")+'","0"'));
      }else{
        assert.match(text,/Synthetic buyer/);
        assert.match(text,/25\.50/);
      }
    }
  }
  if(mode==="local"){
    const encrypted=files.filter(f=>f.endsWith(".bm"));
    assert.equal(encrypted.length,2);
    for(const f of encrypted){
      const content=readFileSync(resolve(cwd,f));
      assert.equal(content.subarray(0,4).toString(),"BM01");
      assert.ok(!content.includes("Private sample")&&!content.includes(password));
    }
  }
  console.log(mode,"passed login, fresh process renewal, invoice, export, logout and re-login");
}finally{
  server.close();
  if(db.databaseName===name)await db.dropDatabase();
  if(cloud.databaseName===remote)await cloud.dropDatabase();
  if(site.db.databaseName.startsWith("lenlu_test_"))await site.db.dropDatabase();
  await Promise.all([control.client.close(),site.client.close()]);
}
