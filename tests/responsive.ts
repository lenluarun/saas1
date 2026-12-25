// Exercise real workspace, platform and public routes on an isolated replica set.
// BM_SCREENS retains captures for visual comparison with the previous build.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { resolve } from "node:path";
import express from "express";
import { chromium } from "playwright-core";

const password = randomUUID(), email = "admin@example.invalid";
Object.assign(process.env, {
  NODE_ENV: "test", DEMO_MODE: "false", ADMIN_EMAIL: email,
  ADMIN_PASSWORD: password, QR_SECRET: randomUUID(),
});
const { app } = await import("../server/index");
const { db, client } = (await import("../server/db")).connection();
const dist = resolve(process.env.BM_DIST || "dist");
app.use(express.static(dist));
app.get("/{*path}", (_, res) => res.sendFile(resolve(dist, "index.html")));
const server = app.listen(0, "127.0.0.1");
await once(server, "listening");
const baseURL = "http://127.0.0.1:" + (server.address() as any).port;
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/chromium" });
const errors = new Set<string>();
const groups = {
  workspace: ["staff/owner#overview", "pos", "grocery/inventory", "fulfilment/orders", "events/manage",
    "customers", "reports", "workspace/bills", "events/bookings", "staff/owner#receipt-studio",
    "scanner", "ticket-scanner", "settings", "profile"],
  owner: ("dashboard analytics audit notifications businesses branches subscriptions feature-pricing branding " +
    "users buyers customers sessions history sales invoices payments checkout products orders returns " +
    "organizers homepage events bookings tickets jobs settings security").split(" ").map(x=>"owner/"+x),
  public: ["", "events", "features", "solutions", "pricing/monthly", "pricing/yearly", "pricing/custom",
    "tickets", "business", "contact", "help", "privacy", "terms", "refund-policy", "register", "join",
    "signup", "phone", "login", "forgot", "reset"],
};
try {
  for (const [group, routes] of Object.entries(groups)) {
    if(process.env.BM_GROUP && process.env.BM_GROUP !== group) continue;
    const page = await browser.newPage({baseURL});
    page.setDefaultTimeout(15000);
    if (group === "workspace") {
      assert.ok((await page.request.post("/api/signup", {data:{
        email:"shop@example.invalid",password,name:"Cedar Market",owner:"Priya Kumar",starter:true,
      }})).ok());
      await db.collection("tenants").updateOne({name:"Cedar Market"},{$set:{plan:"Growth",features:{retail:true,commerce:true,events:true}}});
    }
    if (group === "owner") assert.ok((await page.request.post("/api/login",{data:{email,password}})).ok());
    page.on("pageerror", e=>errors.add(page.url()+" "+e.message));
    const cdp = await page.context().newCDPSession(page);
    for (const route of routes) {
      await page.goto("/"+route);
      await page.waitForFunction(()=> document.body.innerText.length>15 && !/^(Loading|Checking your session)/.test(document.body.innerText));
      await page.evaluate(()=>document.fonts.ready);
      await page.waitForTimeout(140);
      const key = route.replace(/[/#]/g,"-") || "landing";
      for (const [width,scale] of [[320,1],[360,2],[390,1],[600,1],[768,1.5],[800,1],[1024,1.25],[1280,1],[1440,1],[1920,1]]) {
        const height = width < 600 ? 740 : 850;
        await page.setViewportSize({width,height});
        await cdp.send("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:scale,mobile:false});
        await page.evaluate(()=>new Promise<void>(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
        assert.equal(await page.evaluate(()=>innerWidth),width);
        const overflow = await page.evaluate(()=>Math.max(document.body.scrollWidth,document.documentElement.scrollWidth)-innerWidth);
        if(overflow>1) errors.add(key+" at "+width+" overflows by "+overflow);
        if(process.env.BM_SCREENS && (overflow>1 || [320,768,800,1024,1280,1920].includes(width)))
          await page.screenshot({path:resolve(process.env.BM_SCREENS,key+"-"+width+".png"),animations:"disabled",scale:"css"});
      }
      console.log(key, errors.size);
    }
    await page.close();
  }
  assert.deepEqual([...errors], []);
} finally {
  console.log([...errors]);
  await browser.close();
  server.close();
  await db.dropDatabase();
  await client.close();
}
