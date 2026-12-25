import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { mkdirSync, mkdtempSync, existsSync } from "node:fs";
import assert from "node:assert/strict";
import express from "express";
import QRCode from "qrcode";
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
  await QRCode.toFile(resolve(cwd,"scanner-test.png"),"Lenlu BM camera check", {width:360});
  const program = spawn(resolve(process.argv[2]), ["-platform", "offscreen"], {
    cwd,
    windowsHide: true,
    env: { ...process.env, BM_TEST_PASSWORD: password },
  });
  program.stderr.on("data", (line) => console.log(String(line).slice(0, 220)));
  let approved = false, reviewing = false;
  const timer = setInterval(async () => {
    if(reviewing) return;
    reviewing=true;
    try {
      const note=await db.collection("notifications").findOne({email:"shop@example.invalid"});
      if(!note)return;
      clearInterval(timer);
      const response=await fetch("http://127.0.0.1:37127/api/owner/business",{
        method:"POST",headers:{cookie,"content-type":"application/json"},
        body:JSON.stringify({
          ...store, id:note.workspaceRequest.tenant, approveRequest:note.workspaceRequest.id,
          plan:"Growth", status:"active", monthly_fee:0, expires:null,
          features:{retail:true,commerce:true,events:true},
        }),
      });
      approved=response.ok;
      if(!approved)console.error(await response.text());
    } finally { reviewing=false; }
  },100);
  const [exit] = await once(program, "exit");
  clearInterval(timer);
  assert.equal(exit, 0);
  assert.ok(approved);
  assert.equal(await db.collection("sales").countDocuments(), 2);
  assert.equal(await db.collection("sales").countDocuments({status:"Refunded"}), 1);
  assert.equal(
    await db.collection("operations").countDocuments({ kind: "putAway" }),
    1,
  );
  console.log(
    "Native UI passed login, setup, inventory, checkout, refund, offline cash sync, plan request, approval sync, compact layout and logout.",
  );
} finally {
  server.close();
  await db.dropDatabase();
  await client.close();
}
