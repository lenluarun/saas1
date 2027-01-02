// node tests/post-login.mjs local|cloud <LenluBM.exe|test.apk>
// Requires BM_INTEGRATION_TEST=ON, BM_POST_LOGIN_TEST=ON and an isolated runner.
import assert from "node:assert/strict";
import {execFileSync,spawn} from "node:child_process";
import {createHash,randomBytes} from "node:crypto";
import {once} from "node:events";
import {readFileSync} from "node:fs";
import {createServer} from "node:http";
import {resolve} from "node:path";
import {setTimeout as sleep} from "node:timers/promises";

const [edition,binary]=process.argv.slice(2);
assert.ok(["cloud","local"].includes(edition));
const android=binary.endsWith(".apk");
const source=readFileSync(new URL("../server/nativeResources.ts",import.meta.url),"utf8");
const resources=JSON.parse(source.slice(source.indexOf("{"),source.lastIndexOf("}")+1));
const bundle=Buffer.from(resources.studio,"base64");
const core=Buffer.from(JSON.stringify({schema:1,id:"studio",screens:["home","bills","settings"]}));
const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
const key=()=>randomBytes(32).toString("hex");
const manifest={schema:1,tenant:"shop",actor:"owner",operator:"Tester",owner:true,role:"owner",
  roleLabel:"Owner",name:"Test shop",storage:edition,license:"active",paired:false,journalKey:key(),
  expires:new Date(Date.now()+365*86400000).toISOString(),
  packages:[{id:"studio",sha256:hash(core),resourceSha256:hash(bundle)}]};
const snapshot={tenant:{id:"shop",name:"Test shop",brand:{}},user:{id:"owner",role:"owner"},products:[],sales:[]};
let grant,session,renewedAt,firstManifestAt,previousManifestAt;
const counts={};
const server=createServer(async(req,res)=>{
  const path=req.url;
  const n=counts[path]=(counts[path]||0)+1;
  console.log(new Date().toISOString(),edition,req.method,path,n);
  assert.equal(req.headers["x-bm-edition"],edition);
  let raw="";
  for await (const chunk of req)raw+=chunk;
  const body=raw?JSON.parse(raw):{};
  const send=value=>{
    const bytes=Buffer.isBuffer(value);
    res.setHeader("Content-Type",bytes?"application/octet-stream":"application/json");
    res.end(bytes?value:JSON.stringify(value));
  };
  if(path==="/test/pass"){
    assert.ok(android);
    assert.equal(n,1);
    assert.equal(counts["/api/logout"],2);
    assert.equal(req.headers.cookie,undefined);
    return send({ok:true});
  }
  if(path==="/api/native/ready"){
    assert.equal(req.headers.cookie,undefined);
    return send({schema:1,storage:edition});
  }
  if(path==="/api/login"||path==="/api/native/resume"){
    assert.equal(req.method,"POST");
    if(path==="/api/login"){
      assert.ok(n<=2);
      assert.equal(body.email,"owner@example.invalid");
      assert.equal(body.password,"example-only-test-pass");
      assert.equal(body.remember,true);
    }else{
      assert.equal(n,1);
      assert.equal(body.resume,grant);
      renewedAt=Date.now();
    }
    grant=key();session=key();
    res.setHeader("Set-Cookie","tm_session="+session+"; Path=/; HttpOnly; Max-Age=43200");
    return send({resume:grant});
  }
  assert.equal(req.headers.cookie,"tm_session="+session);
  if(path==="/api/logout")return send({ok:true});
  if(path==="/api/native/manifest"){
    assert.ok(n<=11,"Extra workspace reload");
    const now=Date.now();
    if(n===1)firstManifestAt=now;
    if([3,4,10,11].includes(n)){
      const start=n===3?firstManifestAt:n===10?renewedAt:previousManifestAt;
      assert.ok(now-start>45000,"Unexpected early refresh");
      console.log(n<5?"Setup poll":"Dashboard poll",n,now-start,"ms");
      // A slower response makes a transient foreground spinner easier to catch.
      await sleep(700);
    }
    previousManifestAt=now;
    return send(n===1?manifest:{...manifest,now:new Date().toISOString()});
  }
  if(path==="/api/native/packages/studio")return send(core);
  if(path==="/api/native/resources/studio")return send(bundle);
  assert.equal(edition,"cloud","Local business data must stay on the device");
  if(path==="/api/data"){
    assert.ok(n<=11);
    if([3,4,10,11].includes(n))await sleep(700);
    return send(snapshot);
  }
  if(path==="/api/native/setup"){
    assert.equal(n,1);
    manifest.setup={next:"name",deferred:true};
    return send({setup:manifest.setup});
  }
  if(path==="/api/studio/bills"){
    assert.equal(n,1,"Acknowledged edit was uploaded again");
    assert.equal(req.method,"POST");
    assert.ok(body.operation);
    return send({id:"synthetic",reference:"SYN-1"});
  }
  assert.fail("Unexpected API request "+path);
});

server.listen(37127,"127.0.0.1");
await once(server,"listening");
const adb=(...args)=>execFileSync("adb",args,{encoding:"utf8",timeout:60000,maxBuffer:8*1024*1024});
try{
  if(android){
    const pkg="me.lenlu.bm."+edition+".postlogin";
    // Android can restart adbd just after reporting boot completion.
    await sleep(20000);
    adb("wait-for-device");
    adb("reverse","tcp:37127","tcp:37127");
    adb("install",resolve(binary));
    adb("logcat","-c");
    adb("shell","am","start","-W","-n",pkg+"/org.qtproject.qt.android.bindings.QtActivity");
    const end=Date.now()+370000;
    while(!counts["/test/pass"]&&Date.now()<end)await sleep(500);
    if(!counts["/test/pass"]){
      try{
        console.error(adb("logcat","-d","-s","LenluBM","Qt","AndroidRuntime").slice(-3000));
      }catch{console.error("Android diagnostic log unavailable");}
      assert.fail("Android app did not finish the checks");
    }
  }else{
    const child=spawn(resolve(binary),[],{stdio:"inherit",timeout:370000});
    const [code,signal]=await once(child,"exit");
    assert.equal(code,0,"Windows app exited with "+(signal||code));
  }
  assert.equal(counts["/api/login"],2);
  assert.equal(counts["/api/logout"],2);
  assert.equal(counts["/api/native/resume"],1);
  assert.equal(counts["/api/native/manifest"],11);
  assert.equal(counts["/api/studio/bills"]||0,edition==="cloud"?1:0);
  assert.equal(counts["/api/data"]||0,edition==="cloud"?11:0);
  assert.ok(Date.now()-renewedAt>=128000);
  console.log("PASS",android?"Android emulator":"Windows",edition,
    "setup draft, two logins, 64 wakeups, silent renewal, 130 s stable setup and 130 s stable dashboard, two timer polls on each",counts);
}finally{
  server.close();
  server.closeAllConnections();
  if(android){
    try{adb("reverse","--remove","tcp:37127");}
    catch(error){console.warn("Could not remove the test device's port forwarding",error.message);}
  }
}
