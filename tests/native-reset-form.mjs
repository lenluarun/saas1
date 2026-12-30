// Run the test-only Qt target with a disposable loopback fixture.
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {createServer} from "node:http";
import {resolve} from "node:path";
import {mkdirSync} from "node:fs";
const executable=resolve(process.argv[2]), cwd=resolve(process.argv[3]);
mkdirSync(cwd,{recursive:true});
const calls=[];
const server=createServer(async (req,res)=>{
  let raw="";
  for await (const part of req) raw+=part;
  assert.equal(req.method,"POST");
  assert.equal(req.headers["x-bm-client"],"native");
  const data=JSON.parse(raw);
  assert.equal(data.email,"owner@example.invalid");
  if(req.url==="/api/native/auth/forgot")assert.deepEqual(Object.keys(data),["email"]);
  else{
    assert.equal(req.url,"/api/native/auth/reset");
    assert.ok(data.code==="01234567" && data.password==="Test-only-1234");
  }
  calls.push(req.url);
  res.writeHead(200,{"content-type":"application/json"});
  res.end(JSON.stringify({ok:true}));
});
server.listen(37127,"127.0.0.1");
await once(server,"listening");
try{
  const child=spawn(executable,[],{cwd,windowsHide:true,stdio:"inherit",timeout:45000,
    env:{...process.env,QT_QPA_PLATFORM:"offscreen",BM_TEST_RESET_FORM:"1"}});
  const [exit]=await once(child,"exit");
  assert.equal(exit,0);
  assert.deepEqual(calls,["/api/native/auth/forgot","/api/native/auth/reset"]);
  console.log("Qt reset screen passed request, leading zero, confirmation mismatch and sign-in return");
}finally{server.close()}
