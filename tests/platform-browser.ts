import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import path from "node:path";
import express from "express";
import { chromium } from "playwright-core";
const email = "owner@example.invalid",
  password = randomBytes(24).toString("hex");
Object.assign(process.env, {
  NODE_ENV: "test",
  DEMO_MODE: "false",
  ADMIN_EMAIL: email,
  ADMIN_PASSWORD: password,
  QR_SECRET: randomBytes(32).toString("hex"),
});
delete process.env.SETUP_TOKEN;
const { app } = await import("../server/index");
const { db, client } = (await import("../server/db")).connection();
app.use(express.static("dist"));
app.get("/{*path}", (_req, res) =>
  res.sendFile(path.resolve("dist/index.html")),
);
const server = app.listen(0, "127.0.0.1");
await once(server, "listening");
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || "/usr/bin/chromium",
});
const baseURL = "http://127.0.0.1:" + (server.address() as any).port;
const owner = await browser.newPage({
  baseURL,
  viewport: { width: 1300, height: 920 },
});
const buyer = await browser.newPage({
  baseURL,
  viewport: { width: 375, height: 800 },
});
const errors: string[] = [];
for (const page of [owner, buyer]) {
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(15000);
}
try {
  assert.ok(
    (
      await owner.request.post("/api/login", { data: { email, password } })
    ).ok(),
  );
  await owner.goto("/owner/homepage");
  await owner.getByLabel("Headline").fill("City evenings");
  await owner.getByLabel("Announcement",{exact:true}).fill("See our full calendar");
  await owner.getByLabel("Announcement link").fill("https://example.org/calendar");
  await owner.getByLabel("Sign-up button label").fill("Open your workspace");
  await owner.getByLabel("Featured service").selectOption("commerce");
  await owner
    .getByLabel("Introduction")
    .fill("Find a date for your next night out.");
  await owner.getByRole("button", { name: "Save homepage" }).click();
  await owner.getByText("Changes saved.").waitFor();
  await owner.goto("/owner/organizers");
  await owner.getByRole("button", { name: "New event" }).waitFor();
  const office = "/api/owner/organizers/maple";
  const start = Date.now() + 600000;
  const r = await owner.request.post(office + "/manage", {
    data: {
      kind: "event",
      requestId: randomUUID(),
      input: {
        name: "Open Studio",
        venue: "Garden Hall",
        starts_at: new Date(start).toISOString(),
        ends_at: new Date(start + 7200000).toISOString(),
        tiers: [{ name: "Balcony", price: 5000, capacity: 4, group: 1 }],
      },
    },
  });
  assert.equal(r.status(), 200);
  await owner.reload();
  await owner.getByRole("button", { name: "Edit listing" }).click();
  await owner.locator('input[name="slug"]').fill("open-studio");
  await owner.getByText("Visitor information",{exact:true}).click();
  await owner.getByLabel("Schedule and highlights").fill("Doors open at noon");
  await owner.getByLabel("Public help email").fill("help@example.invalid");
  await owner.getByText("Online sales dates and booking limit",{exact:true}).click();
  await owner.getByLabel("Maximum passes per booking").fill("2");
  await owner.getByLabel("Publish on the booking website").check();
  await owner.getByRole("button", { name: "Save listing" }).click();
  await owner.getByText(/Published · Garden Hall/).waitFor();
  await owner.getByText("Organizer UPI payments").click();
  await owner.getByLabel("UPI ID").fill("organizer@bank");
  await owner.getByLabel("Offer direct UPI").check();
  await owner.getByLabel("Confirm your password").fill(password);
  await owner.getByRole("button", { name: "Save UPI settings" }).click();
  await owner.getByText("Payment settings saved.").waitFor();
  await owner.getByRole("button", { name: "New agreement" }).click();
  await owner.getByLabel("Title", { exact: true }).fill("Venue hire");
  await owner.getByLabel("Terms", { exact: true }).fill("Doors open at 7 pm.");
  await owner.getByRole("button", { name: "Save draft" }).click();
  await owner.getByText("Venue hire", { exact: true }).waitFor();
  console.log(
    "Owner homepage, listing, UPI and draft agreement editors passed",
  );
  await buyer.request.post("/api/portal/auth", {
    data: {
      mode: "register",
      role: "attendee",
      email: "buyer@example.invalid",
      password,
      name: "Attendee",
    },
  });
  await buyer.goto("/");
  await buyer.getByText("City evenings").waitFor();
  await buyer.getByRole("link",{name:"Open your workspace"}).waitFor();
  assert.equal(await buyer.getByRole("link",{name:"See our full calendar"}).getAttribute("href"),"https://example.org/calendar");
  assert.equal(await buyer.getByRole("button",{name:"Online orders"}).getAttribute("aria-pressed"),"true");
  await buyer.getByRole("link",{name:"Get custom pricing"}).waitFor();
  await buyer.getByRole("button",{name:"Retail & billing"}).click();
  await buyer.getByRole("checkbox",{name:"Billing & inventory"}).and(buyer.locator(":checked")).waitFor();
  await buyer.getByRole("button",{name:"Events & ticketing"}).click();
  await buyer.locator(".eventrow").waitFor();
  for (const width of [320,360,390,768,1024,1280,1440,1920]) {
    await buyer.setViewportSize({ width, height: 900 });
    assert.ok(
      await buyer.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
      "Home overflow " + width,
    );
  }
  await buyer.setViewportSize({ width: 375, height: 820 });
  await buyer.getByLabel("Tickets available").check();
  await buyer.getByLabel("Find an event").fill("unknown");
  await buyer.getByRole("button", { name: "Clear filters" }).click();
  await buyer.locator(".eventrow").click();
  await buyer.waitForURL("**/e/open-studio");
  await buyer.getByText("4 left", { exact: true }).waitFor();
  await buyer.getByText("Doors open at noon",{exact:true}).waitFor();
  assert.equal(await buyer.getByLabel("Number of passes").getAttribute("max"),"2");
  const calendar=buyer.waitForEvent("download");
  await buyer.getByRole("button",{name:"Add to calendar"}).click();
  assert.equal((await calendar).suggestedFilename(),"open-studio.ics");
  assert.equal(await buyer.locator('meta[name="description"]').count(), 1);
  const structured = JSON.parse(
    (await buyer.locator('script[type="application/ld+json"]').textContent())!,
  );
  assert.equal(structured.name, "Open Studio");
  assert.equal(structured.offers[0].price, 50);
  assert.equal(
    await buyer.locator('link[rel="canonical"]').getAttribute("href"),
    baseURL + "/e/open-studio",
  );
  assert.ok(
    await buyer.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
    "Event overflow",
  );
  // Another operator issuing a pass must update this open page without navigation.
  const issued = await owner.request.post(office + "/manage", {
    data: {
      kind: "issue",
      requestId: randomUUID(),
      input: {
        event_id: (await r.json()).id,
        tier: "Balcony",
        holder: "Guest",
      },
    },
  });
  assert.equal(issued.status(), 200);
  await buyer.getByText("3 left", { exact: true }).waitFor();
  await buyer.getByRole("button", { name: /Continue to payment/ }).click();
  await buyer.getByLabel("12-digit UPI bank reference").fill("123456789012");
  await buyer.getByRole("button", { name: "Submit for verification" }).click();
  await buyer.getByText("Awaiting bank review", { exact: true }).waitFor();
  await owner.reload();
  await owner.getByLabel("Payment search").fill("123456789012");
  await owner.getByRole("button",{name:"Filter payments"}).click();
  await owner.getByText("Verify 123456789012").click();
  await owner.getByLabel("Credited amount").fill("50");
  owner.once("dialog", (d) => d.accept());
  await owner.getByRole("button", { name: "Confirm bank credit" }).click();
  await buyer.getByText("Payment confirmed", { exact: true }).waitFor();
  await buyer.getByRole("link", { name: /Open invoice/ }).waitFor();
  assert.equal(await db.collection("tickets").countDocuments(), 2);
  await buyer.goto("/");
  await buyer.getByRole("link",{name:"Get custom pricing"}).click();
  await buyer.waitForURL("**/#custom-pricing");
  await buyer.getByText("Price on request",{exact:true}).waitFor();
  assert.equal(await buyer.getByText(/Lowest published match/).count(),0);
  await owner.goto("/owner/subscriptions");
  await owner.getByRole("link",{name:"Set feature and quantity prices"}).click();
  const editor=owner.locator("#edit-prices");
  const field=(name:string)=>editor.getByLabel(name,{exact:true});
  await field("Base fee per month (₹)").fill("100");
  await field("Events & ticketing (₹)").fill("200");
  await field("Yearly discount (%)").fill("10");
  await field("Staff members included").fill("2");
  await field("Staff members rate (₹)").fill("30");
  await field("Tickets included").fill("50");
  await field("Tickets rate (₹)").fill("2.50");
  await editor.getByRole("button",{name:"Add feature"}).click();
  await field("Feature name").fill("Gate scanners");
  await field("Unit (optional)").fill("device");
  await field("Feature rate (₹)").fill("40");
  await field("Feature units included").fill("1");
  await owner.locator(".finder-result").getByText(/₹300/).waitFor();
  await editor.getByRole("button",{name:"Save draft"}).click();
  await owner.getByText(/Private draft saved/).waitFor();
  await buyer.reload();
  await buyer.getByText("Price on request",{exact:true}).waitFor();
  await owner.reload();
  await field("Feature name").waitFor();
  assert.equal(await field("Feature name").inputValue(),"Gate scanners");
  owner.once("dialog",d=>d.accept());
  await editor.getByRole("button",{name:"Publish prices"}).click();
  await owner.getByText(/Rates published/).waitFor();
  await buyer.reload();
  await buyer.getByRole("button",{name:"Events & ticketing"}).click();
  await buyer.locator(".finder-result strong").filter({hasText:"₹300"}).waitFor();
  await buyer.getByLabel("Staff members",{exact:true}).fill("7");
  await buyer.getByLabel("Tickets",{exact:true}).fill("250");
  await buyer.getByLabel("Gate scanners",{exact:true}).check();
  await buyer.getByLabel("Gate scanners quantity",{exact:true}).fill("4");
  await buyer.locator(".finder-result strong").filter({hasText:"₹1,070"}).waitFor();
  await buyer.getByRole("button",{name:"Retail & billing"}).click();
  assert.equal(await buyer.getByLabel("Tickets",{exact:true}).inputValue(),"250");
  assert.equal(await buyer.getByLabel("Gate scanners quantity",{exact:true}).inputValue(),"4");
  await buyer.getByRole("button",{name:"Yearly",exact:true}).click();
  await buyer.getByText(/You save ₹1,284 per year/).waitFor();
  await buyer.locator(".finder-result strong").filter({hasText:"₹11,556"}).waitFor();
  for (const width of [320,360,390,600,768,800,801,1024,1280,1440,1920]){
    await buyer.setViewportSize({width,height:900});
    assert.ok(await buyer.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),"Pricing overflow "+width);
    await buyer.locator(".finder-cycle").scrollIntoViewIfNeeded();
    // Keep named functions in Node. tsx may decorate them with __name,
    // which is unavailable in the isolated browser context.
    const pricing = buyer.locator("#custom-pricing");
    for (const group of [
      [".finder-result", ".price-lines", ".finder-contact"],
      [".finder-fields", ".compact-total", ".extra-row"],
    ]) {
      let bottom = 0;
      for (const selector of group) {
        const rect = await pricing.locator(selector).first().boundingBox();
        assert.ok(rect && rect.height > 0, selector + " missing at " + width);
        if (selector !== group[0])
          assert.ok(bottom <= rect.y + 1, selector + " overlaps at " + width);
        bottom = rect.y + rect.height;
      }
    }
  }
  if(process.env.BM_PREVIEW){
    await buyer.evaluate(()=>document.fonts.ready);
    await buyer.locator("#custom-pricing").screenshot({path:".data/pricing.png",animations:"disabled"});
  }
  await buyer.getByLabel("Business or event name").fill("Garden Studio");
  await buyer.getByLabel("Reply email").fill("garden@example.invalid");
  await buyer.getByRole("button",{name:"Request my quote"}).click();
  await buyer.getByText("Request received").waitFor();
  await owner.goto("/owner/notifications");
  await owner.getByText(/Custom pricing request · Garden Studio/).waitFor();
  const enquiry=await db.collection("notifications").findOne({email:"garden@example.invalid"});
  assert.match(enquiry!.message,/Yearly billing/);
  assert.match(enquiry!.message,/Tickets · 250/);
  assert.equal(enquiry!.quote.breakdown.total,1155600);
  assert.match(enquiry!.message,/4 selected · 1 included · 3 ×/);
  assert.match(enquiry!.message,/Estimate ₹11,556 per year/);
  await owner.goto("/owner/feature-pricing");
  owner.once("dialog",d=>d.accept());
  await owner.getByRole("button",{name:"Pause prices"}).click();
  await owner.getByText(/Prices paused/).waitFor();
  await buyer.reload();
  await buyer.getByText("Price on request",{exact:true}).waitFor();
  console.log("Private draft, publish, per-unit estimates, annual discount, enquiry and pause passed");
  assert.deepEqual(errors, []);
  console.log(
    "Responsive layouts and direct bank review through pass issuance passed",
  );
} finally {
  await browser.close();
  server.close();
  await db.dropDatabase();
  await client.close();
}
