import { randomUUID, randomBytes } from "node:crypto";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { mkdirSync, mkdtempSync, existsSync, readdirSync, readFileSync, writeFileSync, unlinkSync } from "node:fs";
import assert from "node:assert/strict";
import express from "express";
import QRCode from "qrcode";
import { reportFixture, verifyReports } from "./native-reports";
Object.assign(process.env, {
  NODE_ENV: "test",
  ADMIN_EMAIL: "admin@example.invalid",
  ADMIN_PASSWORD: randomUUID(),
  QR_SECRET: randomUUID(),
});
const { app } = await import("../server/index");
app.use(express.static("public"));
const { db, client } = (await import("../server/db")).connection();
const gateway=express();
mkdirSync(".data", { recursive: true });
const cwd = mkdtempSync(resolve(".data/native-"));
gateway.use((req,_res,next)=>{
  if (existsSync(resolve(cwd,"offline"))) req.socket.destroy();
  else next();
});
// The Qt harness uses an isolated website fixture. Exercise the production
// preflight before allowing any native login to reach that fixture.
let probes=0, nativeLogins=0;
gateway.get("/api/native/ready",(req,res)=>{
  assert.equal(req.get("X-BM-Client"),"native");
  assert.equal(req.get("cookie"),undefined);
  assert.equal(req.get("authorization"),undefined);
  assert.equal(req.get("cache-control"),"no-store");
  assert.equal(req.get("accept"),"application/json");
  probes++;
  if([3,5,8].includes(probes)){
    assert.deepEqual(Object.keys(req.query),["check"]);
    assert.match(String(req.query.check),/^[a-f0-9-]{36}$/i);
  }else assert.deepEqual(Object.keys(req.query),[]);
  if(probes===1)return res.status(503).json({error:"Unavailable"});
  if(probes<=3)return res.json({storage:"sheets",schema:2});
  if(probes<=5)return res.json({storage:"site",schema:1});
  if(probes===6)return res.status(409).json({code:"BM_SETUP_REQUIRED"});
  // A stale gateway response recovers on the fresh anonymous check.
  if(probes===7)return res.type("html").send("<html>Sign in</html>");
  res.json({storage:"sheets",schema:1});
});
gateway.post("/api/login",(req,_res,next)=>{
  if(req.get("X-BM-Client")==="native"){
    nativeLogins++;
    assert.equal(probes,7+nativeLogins);
  }
  next();
});
// Interrupt before commit, lose the first acknowledgement, then send an
// incomplete success after restart. All attempts must use the original ID.
const packAttempts:string[]=[];
gateway.post("/api/action/pack", express.json(), (req,res,next)=>{
  packAttempts.push(JSON.stringify(req.body));
  const attempt=packAttempts.length;
  if(attempt===1)return res.status(503).end();
  const json=res.json.bind(res);
  res.json=body=>{
    if(attempt===2)return res.status(502).end();
    return json(attempt===3 ? {} : body);
  };
  next();
});
// Only the marked bill-cache stages use the bulk fixture. Normal invoice
// creation, versioning and downloads still go through the server.
gateway.get("/api/studio/bills",(req,res,next)=>{
  if(!existsSync(resolve(cwd,"cache-rows")))return next();
  const size=existsSync(resolve(cwd,"cache-bytes"))?100000:1;
  res.json(Array.from({length:55},(_,i)=>({id:String(i),reference:"Probe-"+i,total:2550,token:"should-remove",
    document:{customer:"Synthetic",payment:"remove",notes:"x".repeat(size)}})));
});
gateway.use(app);
const server = gateway.listen(37127, "127.0.0.1");
await once(server, "listening");
try {
  const password = randomUUID();
  const signup = await fetch("http://127.0.0.1:37127/api/signup", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: "shop@example.invalid",
      password,
      name: "Cedar Market",
      owner: "Priya Kumar",
      starter: true,
    }),
  });
  assert.equal(signup.status, 200);
  const store = { name: "Cedar Market" };
  // Enroll through the real backend, then sign in with a TOTP on first
  // launch and a one-use recovery code on the restarted device.
  const enroll = async (path: string, body: object) => {
    const response = await fetch("http://127.0.0.1:37127/api/security/" + path, {
      method:"POST",headers:{"content-type":"application/json",cookie:signup.headers.get("set-cookie")!.split(";")[0]},
      body:JSON.stringify({current:password,...body}),
    });
    assert.equal(response.status,200);
    return response.json();
  };
  const {otp} = await import("../server/security");
  const factor = otp((await enroll("enroll",{})).key);
  const {codes} = await enroll("verify",{code:factor.generate()});
  const shopLogin = (code="") => fetch("http://127.0.0.1:37127/api/login",{
    method:"POST",headers:{"content-type":"application/json"},
    body:JSON.stringify({email:"shop@example.invalid",password,code}),
  });
  assert.equal((await shopLogin()).status,401);
  const authenticated=await shopLogin(codes[0]);
  assert.equal(authenticated.status,200);
  const shopCookie=authenticated.headers.get("set-cookie")!.split(";")[0];
  assert.equal((await shopLogin(codes[0])).status,401);
  await db.collection("tenants").updateOne(store, {
    $set: {
      features: { retail: true, events: false, commerce: false },
      expires: new Date(Date.now() + 36 * 3600000),
    },
  });
  const admin = await fetch("http://127.0.0.1:37127/api/login", {
    method:"POST", headers:{"content-type":"application/json"},
    body:JSON.stringify({email:process.env.ADMIN_EMAIL,password:process.env.ADMIN_PASSWORD}),
  });
  assert.equal(admin.status,200);
  const cookie=admin.headers.get("set-cookie")!.split(";")[0];
  console.log("Screens", cwd);
  writeFileSync(resolve(cwd,"report-fixture.json"),JSON.stringify(reportFixture));
  await QRCode.toFile(resolve(cwd,"scanner-test.png"),"Lenlu BM camera check", {width:360});
  const wrappingKey=randomBytes(32).toString("hex");
  const launch = (resume = 0) => spawn(resolve(process.argv[2]), ["-platform", "offscreen"], {
    cwd,
    windowsHide: true,
    env: { ...process.env, QT_FORCE_STDERR_LOGGING:"1", QT_LOGGING_TO_CONSOLE:"1", BM_TEST_WRAPPING_KEY:wrappingKey,
      ...(resume===3 ? {BM_TEST_COLD_OFFLINE:"1"} : {BM_TEST_PASSWORD:password,BM_TEST_FACTOR:resume?codes[resume]:factor.generate()}),
      ...(resume===0 || resume===1 ? {BM_TEST_SAVE_SESSION:"1"} : {}),
      ...(resume ? { BM_TEST_RESUME: "1" } : {}), ...(resume===2 ? { BM_TEST_PACK_RESUME:"1" } : {}) },
  });
  const run = async (resume = 0) => {
    const program = launch(resume);
    let stopped=false;
    program.stderr.on("data", line => {
      if(resume===1 && String(line).includes("PACK_RESTART_READY"))stopped=program.kill("SIGKILL");
      if (!String(line).includes("propagateSizeHints")) console.log(String(line).slice(0, 220));
    });
    const [exit] = await once(program, "exit");
    return stopped ? "killed" : exit;
  };
  assert.equal(await run(), 42);
  assert.equal(nativeLogins,1);
  assert.equal(probes,8);
  const journal = resolve(cwd, "outbox");
  const files = readdirSync(journal, {recursive:true}).map(String).filter(f => f.endsWith(".bm"));
  // Remembered sign-in creates a separate encrypted snapshot beside the one
  // pending checkout. Replaying the checkout must never replay the snapshot.
  assert.equal(files.length, 2);
  assert.equal(files.filter(f => /(^|[\\/])sale-/.test(f)).length, 1);
  assert.equal(files.filter(f => /(^|[\\/])workspace-/.test(f)).length, 1);
  for (const file of files) {
    const encrypted = readFileSync(resolve(journal, file));
    assert.equal(encrypted.subarray(0,4).toString(), "BM01");
    for (const value of ["product_id", "payments", "Cedar Market", "shop@example.invalid", password]) {
      assert.ok(!encrypted.includes(value), "Private data in journal or cache");
    }
  }
  assert.equal(await db.collection("sales").countDocuments(), 1);
  // Also verify that setup restores from the server on a fresh device profile.
  const config = resolve(cwd, "Lenlu Groups");
  for (const f of readdirSync(config)) {
    if (f.endsWith(".ini")) writeFileSync(resolve(config,f),"");
  }
  // The end-of-day export must include a new credit against an archived sale,
  // while the recent performance report must keep its original sales window.
  const {dayStart}=await import("../server/db");
  const tenant=await db.collection("tenants").findOne(store);
  assert.ok(tenant);
  await db.collection("sales").insertMany(Array.from({length:51},(_,i)=>{
    const id="archive-"+String(i).padStart(2,"0");
    return {tenant_id:tenant.id,id,reference:id,created_at:dayStart(90),channel:"Retail POS",
      customer:"Past customer",cashier_id:"former",cashier:"Former staff",total:500,subtotal:500,tax:0,
      discount:0,status:i?"Paid":"Partially refunded",refundTotal:i?0:40,
      credits:i?[]:[{created_at:dayStart().toISOString(),total:40,payments:[{method:"Cash",amount:40}]}]};
  }));
  let approved = false, reviewing = false, downgraded = false;
  let business = "";
  const timer = setInterval(async () => {
    if(reviewing) return;
    reviewing=true;
    try {
      if(approved){
        if(!existsSync(resolve(cwd,"downgrade")))return;
        clearInterval(timer);
        const changed=await fetch("http://127.0.0.1:37127/api/owner/business",{
          method:"POST",headers:{cookie,"content-type":"application/json"},
          body:JSON.stringify({
            ...store,id:business,plan:"Free",status:"active",monthly_fee:0,expires:null,
            features:{retail:true,commerce:false,events:false},
          }),
        });
        assert.equal(changed.status,200);
        downgraded=true;
        return;
      }
      const note=await db.collection("notifications").findOne({email:"shop@example.invalid"});
      if(!note)return;
      business=note.workspaceRequest.tenant;
      const response=await fetch("http://127.0.0.1:37127/api/owner/business",{
        method:"POST",headers:{cookie,"content-type":"application/json"},
        body:JSON.stringify({
          ...store, id:note.workspaceRequest.tenant, approveRequest:note.workspaceRequest.id,
          plan:"Growth", status:"active", monthly_fee:0, expires:null,
          features:{retail:true,commerce:true,events:true},
        }),
      });
      approved=response.ok;
      if(!approved)throw Error(await response.text());
      async function issue(kind: string, input: object) {
        const r = await fetch("http://127.0.0.1:37127/api/action/"+kind, {
          method:"POST", headers:{cookie:shopCookie,"content-type":"application/json"},
          body:JSON.stringify({tenant:note!.workspaceRequest.tenant,actor:note!.workspaceRequest.actor,id:randomUUID(),input}),
        });
        const result = await r.json();
        assert.equal(r.status,200,result.error);
        return result;
      }
      const event = await issue("event",{
        name:"Live entry",venue:"North",starts_at:new Date(Date.now()-60000),
        ends_at:new Date(Date.now()+3600000),tiers:[{name:"Group",group:2,capacity:6,price:0}],
      });
      const pass = await issue("issue",{event_id:event.id,tier:"Group",holder:"Gate test"});
      writeFileSync(resolve(cwd,"entry-code"),pass.number);
    } finally { reviewing=false; }
  },100);
  assert.equal(await run(1),"killed");
  const packs=()=>readdirSync(journal,{recursive:true}).map(String).filter(f=>/pack-.*\.bm$/.test(f));
  assert.equal(packs().length,1);
  const savedPack=readFileSync(resolve(journal,packs()[0]));
  assert.equal(savedPack.subarray(0,4).toString(),"BM01");
  assert.ok(!savedPack.includes("tracking") && !savedPack.includes(JSON.parse(packAttempts[0]).input.tracking));
  assert.equal(await db.collection("operations").countDocuments({kind:"pack"}),1);
  writeFileSync(resolve(cwd,"offline"),"");
  const loginsBefore=nativeLogins;
  try {assert.equal(await run(3),43);} finally {unlinkSync(resolve(cwd,"offline"));}
  assert.equal(nativeLogins,loginsBefore);
  assert.equal(await db.collection("bills").countDocuments({"document.customer":"Offline customer"}),0);
  const exit = await run(2);
  clearInterval(timer);
  assert.equal(exit, 0);
  assert.equal(packs().length,0);
  assert.equal(await db.collection("bills").countDocuments({"document.customer":"Offline customer",total:700}),1);
  assert.ok(approved && downgraded);
  const remaining = readdirSync(journal, {recursive:true}).map(String);
  assert.deepEqual(remaining.filter(f => /(^|[\\/])(sale|workspace)-.*\.bm$/.test(f)), []);
  assert.equal((await shopLogin(codes[1])).status,401);
  assert.equal(await db.collection("customers").countDocuments({email:"loyalty@example.invalid"}),1);
  assert.equal(await db.collection("products").countDocuments({hsn:"1905"}),1);
  assert.equal(await db.collection("bills").countDocuments({version:2,total:2550,"document.notes":"Collect at counter"}),1);
  assert.equal(await db.collection("orders").countDocuments({customer:"Cedar",status:"Ready for dispatch"}),1);
  assert.equal(await db.collection("events").countDocuments({name:"Native event","tiers.group":2,"questions.label":"Team"}),1);
  assert.equal(await db.collection("tenants").countDocuments({"brand.invoice.fields.key":"custom"}),1);
  assert.equal(await db.collection("tickets").countDocuments({ gate: "North", reported_at: { $type: "date" } }),1);
  assert.equal(await db.collection("operations").countDocuments({kind:"checkin"}),1);
  assert.equal(packAttempts.length,4);
  assert.equal(new Set(packAttempts).size,1);
  assert.equal(await db.collection("operations").countDocuments({kind:"pack"}),1);
  verifyReports(cwd);
  const exported = readdirSync(cwd);
  const getFile = (part:string) => readFileSync(resolve(cwd,exported.find(x => x.includes(part))!));
  assert.ok(getFile(".pdf").subarray(0,5).equals(Buffer.from("%PDF-")));
  assert.deepEqual([...getFile(".bin").subarray(-3)],[29,86,0]);
  assert.match(getFile("z-report").toString(), /"9.60","10.00","0.40"/);
  assert.match(getFile("hsn-summary").toString(), /"10.00"/);
  assert.match(getFile("Lenlu-overall-").toString(), /"Overall","2","20.00","10.00","10.00","5.00"/);
  assert.match(getFile("Lenlu-staff-").toString(), /"Staff ID","Name","Role","Department"/);
  assert.match(getFile("Lenlu-payments-").toString(), /"All","Cash","10.00"/);
  assert.match(getFile("Lenlu-hourly-").toString(), /"Hour \(IST\)"/);
  assert.match(getFile("Lenlu-sales-report-").toString(), /"Date \(IST\)","Staff ID"/);
  assert.equal(await db.collection("sales").countDocuments(), 54);
  const replacement = await db.collection("sales").findOne({replacementFor:{$type:"string"}});
  assert.ok(replacement);
  assert.equal(await db.collection("sales").countDocuments({
    credits:{$elemMatch:{reference:replacement.replacementFor,replacement:replacement.reference}},
  }),1);
  assert.equal(await db.collection("sales").countDocuments({status:"Refunded"}), 1);
  assert.equal(
    await db.collection("operations").countDocuments({ kind: "putAway" }),
    1,
  );
  console.log(
    "Native UI passed MFA, recovery, product and loyalty QR, shipping, setup, inventory, checkout, refund, exchange, packing, bill PDF, editors, encrypted restart recovery, offline gate sync, report exports, plan request, approval sync, package removal, compact layout and logout.",
  );
} finally {
  server.close();
  await db.dropDatabase();
  await client.close();
}
