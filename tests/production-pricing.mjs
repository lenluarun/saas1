import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const base=process.env.BM_PRICING_ORIGIN || "https://bm.lenlu.me";
assert.ok(base==="https://bm.lenlu.me" || /^http:\/\/127\.0\.0\.1:\d+$/.test(base),"Expected BM production or loopback");
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
try {
  const page=await browser.newPage({serviceWorkers:"block"});
  page.setDefaultTimeout(20000);
  await page.route("**/*", route=>{
    const req=route.request();
    const permitted=["GET","HEAD"].includes(req.method()) && new URL(req.url()).origin===base;
    return permitted ? route.continue() : route.abort();
  });
  const errors=[];
  page.on("pageerror",e=>errors.push(e.name));
  page.on("response",r=>{
    const path=new URL(r.url()).pathname;
    if(path.startsWith("/api/")||r.request().resourceType()==="document")
      console.log("BM pricing response",path,r.status());
  });
  await page.goto(base+"/",{waitUntil:"domcontentloaded"});
  const inventory=await page.evaluate(async()=>{
    const result={};
    for(const path of ["/api/public/feature-pricing","/api/owner/feature-pricing","/api/public/plans","/health/public","/health/ready","/health/database"]){
      const response=await fetch(path,{cache:"no-store",redirect:"error",credentials:"omit",signal:AbortSignal.timeout(20000)});
      result[path]=response.status;
      if(response.ok && path==="/api/public/feature-pricing"){
        const data=await response.json();
        result.configured=data.published!==null;
        result.publicFields=Object.keys(data);
      }
      if(response.ok && path==="/api/public/plans"){
        const plans=await response.json();
        result.plans=plans.length;
        result.reservedVisible=plans.some(p=>p.name==="__feature_pricing_v1");
      }
    }
    return result;
  });
  console.log("BM pricing status",JSON.stringify(inventory));
  for(const [path,code] of Object.entries(inventory)) if(path.startsWith("/"))
    assert.equal(code,path.startsWith("/api/owner/")?401:200,path);
  assert.deepEqual(inventory.publicFields,["published"]);
  assert.ok(inventory.plans>0);
  assert.equal(inventory.reservedVisible,false);
  await page.getByRole("link",{name:"Get custom pricing"}).click();
  await page.waitForURL(base+"/#custom-pricing");
  await page.locator(".finder-result strong").waitFor();
  if(!inventory.configured) await page.getByText("Price on request",{exact:true}).waitFor();
  assert.equal(await page.getByText(/Lowest published match/).count(),0);
  await page.getByLabel("Events & ticketing",{exact:true}).check();
  await page.getByLabel("Billing & inventory",{exact:true}).check();
  await page.getByLabel("Staff members",{exact:true}).fill("7");
  await page.getByLabel("Products",{exact:true}).fill("500");
  const tickets=page.getByLabel("Tickets",{exact:true});
  await tickets.fill("250");
  await page.getByRole("button",{name:"Yearly",exact:true}).click();
  const submit=page.getByRole("button",{name:"Request my quote"});
  assert.ok(await submit.isEnabled());
  await tickets.fill("-1");
  assert.ok(await submit.isDisabled());
  await tickets.fill("250");
  assert.ok(await submit.isEnabled());
  console.log("BM pricing selection, yearly, quantity validation passed");
  for(const width of [1440,1280,768,390,360]){
    await page.setViewportSize({width,height:900});
    const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
    console.log("BM pricing viewport",width,"overflow",overflow);
    assert.ok(overflow<2);
  }
  await page.goto(base+"/owner/feature-pricing",{waitUntil:"domcontentloaded"});
  await page.locator("input[name=email]").waitFor();
  assert.equal(await page.locator("#edit-prices").count(),0);
  assert.deepEqual(errors,[]);
  console.log("BM pricing, owner access and public layout checks passed");
}finally{await browser.close()}
