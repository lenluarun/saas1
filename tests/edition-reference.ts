// Capture the unmodified website with the same synthetic business as edition-ui.ts.
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {once} from "node:events";
import {mkdirSync, mkdtempSync} from "node:fs";
import {resolve} from "node:path";
import express from "express";
import {chromium} from "playwright-core";

assert.match(process.env.MONGODB_TEST_URI || "", /^mongodb:\/\/127\.0\.0\.1:\d+\/\?replicaSet=\w+$/);
Object.assign(process.env, {
  NODE_ENV:"test", DEMO_MODE:"false", ADMIN_EMAIL:"admin@example.invalid",
  ADMIN_PASSWORD:randomUUID(), QR_SECRET:randomUUID(),
});
const {app}=await import("../server/index");
const {connection}=await import("../server/db");
const {db,client}=connection();
assert.match(db.databaseName,/^lenlu_test_[a-f0-9]{32}$/);
mkdirSync(".data",{recursive:true});
const output=mkdtempSync(resolve(".data/edition-reference-"));
console.log("Reference",output);
const dist=resolve(process.env.BM_DIST || "dist");
app.use(express.static(dist));
app.get("/{*path}",(_,res)=>res.sendFile(resolve(dist,"index.html")));
const server=app.listen(0,"127.0.0.1");
await once(server,"listening");
const baseURL="http://127.0.0.1:"+(server.address() as {port:number}).port;
try {
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH});
  try {
    const page=await browser.newPage({baseURL,viewport:{width:1280,height:850},
      deviceScaleFactor:1,colorScheme:"light",serviceWorkers:"block"});
    await page.route(/^https?:/,route=>new URL(route.request().url()).origin===baseURL?
      route.continue():route.abort());
    const errors:string[]=[];
    page.on("pageerror",error=>errors.push(error.message));
    const business={name:"Example shop",owner:"Owner",email:"owner@example.invalid",password:randomUUID(),starter:false};
    assert.equal((await page.request.post("/api/signup",{data:business})).status(),200);
    const tenant=await db.collection("tenants").findOne({name:business.name});
    assert.ok(tenant);
    await db.collection("tenants").updateOne({_id:tenant._id},{$set:{
      plan:"Starter",features:{retail:true,commerce:false,events:false}
    }});
    async function capture(route:string,title:RegExp,name:string){
      await page.goto(route);
      await page.getByText(title).first().waitFor({state:"visible",timeout:15000});
      await page.evaluate(async()=>{
        await document.fonts.ready;
        await new Promise<void>(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())));
      });
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),1280);
      await page.screenshot({path:resolve(output,name+".png"),animations:"disabled",scale:"css"});
    }
    await capture("/staff/owner#overview",/^Business overview$/i,"overview");
    assert.equal((await page.request.post("/api/action/product",{data:{
      tenant:tenant.id,actor:"owner",id:randomUUID(),input:{
        name:"Private sample",sku:"TEST01",barcode:"7891234567890",symbology:"code128",
        category:"General",unit:"ea",price:1000,stock:5,reorder:0,tax:0
      }
    }})).status(),200);
    await capture("/grocery/inventory",/^Private sample$/i,"inventory");
    assert.deepEqual(errors,[]);
    console.log("Website overview and inventory captured with matching owner, plan, product and viewport");
  } finally {await browser.close()}
} finally {
  server.close();
  await db.dropDatabase();
  await client.close();
}
