import { readFile } from "node:fs/promises";
import { unzipSync } from "fflate";
import jsQR from "jsqr";
import { PDFDocument } from "pdf-lib";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { randomUUID, randomBytes } from "node:crypto";
import express from "express";
import { once } from "node:events";
import path from "node:path";
const email = "test@example.invalid",
  password = randomBytes(24).toString("hex");
Object.assign(process.env, {
  NODE_ENV: "test",
  DEMO_MODE: "false",
  ADMIN_EMAIL: email,
  ADMIN_PASSWORD: password,
  QR_SECRET: randomBytes(48).toString("hex"),
});
delete process.env.SETUP_TOKEN;
const { app } = await import("../server/index");
const { db, client } = (await import("../server/db")).connection();
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || "/usr/bin/chromium",
});
app.use(express.static("dist"));
app.get("/{*path}", (_req, res) =>
  res.sendFile(path.resolve("dist/index.html")),
);
const server = app.listen(0, "127.0.0.1");
await once(server, "listening");
const ownerContext = await browser.newContext({
  baseURL: "http://127.0.0.1:" + (server.address() as any).port,
  viewport: { width: 1280, height: 850 },
});
const page = await ownerContext.newPage();
async function waitForSync(check: () => Promise<boolean>) {
  const deadline = Date.now() + 30000;
  while (!(await check())) {
    if (Date.now() > deadline) throw Error("Offline operations failed to sync");
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}
function holdRequest() {
  let resolve!: () => void;
  const promise = new Promise<void>((release) => {
    resolve = release;
  });
  return { promise, resolve };
}
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("response", (r) => {
  if (r.status() >= 500)
    errors.push(new URL(r.url()).pathname + " " + r.status());
});
try {
  let accountLookups = 0;
  page.on("request", (req) => {
    if (new URL(req.url()).pathname === "/api/portal/account") accountLookups++;
  });
  const programme = holdRequest();
  await page.route("**/api/portal/programme", async (route) => {
    await programme.promise;
    await route.fulfill({
      status: 503,
      json: { error: "Service unavailable" },
    });
  });
  await page.goto("/");
  await page.locator(".posterhero h1").waitFor({ timeout: 3000 });
  await page.getByText("Loading programme…").waitFor();
  assert.equal(accountLookups, 0);
  assert.equal(await page.getByText(/No events are scheduled/).count(), 0);
  programme.resolve();
  await page.getByRole("link", { name: "Explore features" }).waitFor();
  await page
    .getByText("The event programme is temporarily unavailable.")
    .waitFor();
  await page.unroute("**/api/portal/programme");
  assert.deepEqual(errors.splice(0), ["/api/portal/programme 503"]);
  await page.getByRole("button", { name: "Try again" }).click();
  await page.getByText("Upcoming events").waitFor();
  assert.equal(
    await page.getByRole("link", { name: "Owner portal" }).count(),
    0,
  );
  await db.collection("plans").insertOne({
    name: "Growth",
    monthly: 0,
    annual: 0,
    trialDays: 10,
    features: { retail: true, events: true },
    limits: { products: 2500 },
  });
  await page
    .locator(".pressnav")
    .getByRole("link", { name: "Pricing" })
    .click();
  await page.getByText("10-day trial").waitFor();
  assert.equal(await page.locator(".pricing-grid section").count(), 6);
  const quoted = page.locator(".growth-plan .plan-price");
  assert.match(await quoted.innerText(), /₹0 \/ month/);
  assert.doesNotMatch(await quoted.innerText(), /\/ year/);
  await page.getByRole("link", { name: /Yearly/ }).click();
  await page.getByText("10-day trial").waitFor();
  assert.match(await quoted.innerText(), /₹0 \/ year/);
  assert.equal(new URL(page.url()).pathname, "/pricing/yearly");
  const session = holdRequest();
  await page.route(
    "**/api/data?view=owner",
    async (route) => {
      await session.promise;
      await route.abort();
    },
    { times: 1 },
  );
  await page.goto("/owner");
  await page.getByText("Checking your session…").waitFor({ timeout: 3000 });
  session.resolve();
  await page.getByRole("alert").waitFor();
  const mode = holdRequest();
  await page.route("**/api/mode", async (route) => {
    await mode.promise;
    await route.fulfill({
      json: { demo: false, setup: false, available: false },
    });
  });
  await page.getByRole("button", { name: "Try again" }).click();
  await page
    .getByRole("heading", { name: "Owner sign-in" })
    .waitFor({ timeout: 3000 });
  assert.equal(
    await page
      .getByRole("button", { name: "Checking connection…" })
      .isDisabled(),
    true,
  );
  mode.resolve();
  await page.getByRole("button", { name: "Check again" }).waitFor();
  await page.getByRole("link", { name: "Back to homepage" }).waitFor();
  assert.equal(await page.locator('a[href="/forgot"]').count(), 0);
  assert.equal(await page.locator("input[name=password]").isDisabled(), true);
  await page.unroute("**/api/mode");
  await page.getByRole("button", { name: "Check again" }).click();
  console.log("Programme and login recovery passed");
  await page.fill("input[name=email]", email);
  await page.fill("input[name=password]", password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForSelector(".bm-metrics");
  const requests: string[] = [];
  page.on("request", (req) => requests.push(req.url()));
  await page.route("**/api/owner/overview?*", (route) => route.abort(), {
    times: 1,
  });
  await page.reload();
  await page.getByRole("button", { name: "Try again" }).click();
  await page.waitForSelector(".bm-metrics");
  assert.ok(requests.some((url) => url.endsWith("/api/data?view=owner")));
  assert.ok(
    !requests.some(
      (url) => url.endsWith("/api/mode") || url.endsWith("/api/data"),
    ),
  );
  await page.getByLabel("Switch theme").click();
  await page.waitForSelector("html[data-theme=dark]");
  const pricing = await ownerContext.newPage();
  await pricing.goto("/pricing");
  const growth = pricing
    .locator(".pricing-grid section")
    .filter({ hasText: "Growth" });
  await growth.getByText(/Event tickets/).waitFor();
  await page.goto("/owner/subscriptions");
  await page.getByLabel("Plan", { exact: true }).selectOption("Growth");
  await page.getByLabel("monthly price").fill("125.50");
  await page.getByLabel("annual price").fill("1250");
  await page.getByLabel("Maximum events").fill("7");
  await page.getByRole("checkbox", { name: "events" }).uncheck();
  await page.getByRole("button", { name: "Save plan" }).click();
  await growth
    .locator(".plan-price")
    .getByText(/₹125\.50/, { exact: false })
    .waitFor({ timeout: 5000 });
  assert.doesNotMatch(await growth.innerText(), /₹1,250 \/ year/);
  await pricing.getByRole("link", { name: /Yearly/ }).click();
  await growth.getByText(/Save ₹256 a year/).waitFor();
  assert.match(await growth.innerText(), /₹1,250 \/ year/);
  assert.doesNotMatch(await growth.innerText(), /Event tickets/);
  const saved = await db.collection("plans").findOne({ name: "Growth" });
  assert.equal(saved?.features.events, false);
  assert.equal(saved?.limits.events, 7);
  await pricing.close();
  console.log("Live pricing and independent event limits and features passed");
  await page.goto("/owner/businesses");
  await page.getByText("Add business").click();
  for (const [key, value] of Object.entries({
    name: "Test shop",
    slug: "test-shop",
    owner: "Test operator",
    email: "shop@example.invalid",
    password,
  }))
    await page.fill("input[name=" + key + "]", value);
  await page.getByText("Save business").click();
  await page.getByText("Test shop", { exact: true }).waitFor();
  console.log("Owner login, refresh, theme and business creation passed");
  const testShop = page.locator(".bm-entry").filter({ hasText: "Test shop" });
  await testShop.getByRole("button", { name: "Edit", exact: true }).click();
  await page.locator("select[name=plan]").selectOption("Growth");
  await page.getByLabel("Paid extra accounts").fill("2");
  await page.getByLabel(/I verified payment/).check();
  await page.getByText("Save business").click();
  await testShop.getByText(/2 paid Google add-ons/).waitFor();
  console.log("Paid Growth add-ons activated by platform owner");
  // A failure to resolve the tenant display names must not hide the accounts.
  await page.route("**/api/owner/overview?*", (route) => route.abort(), {
    times: 1,
  });
  await page.goto("/owner/users");
  await page.getByRole("alert").waitFor();
  await page
    .getByRole("cell", { name: "Platform owner", exact: true })
    .waitFor();
  await page.getByRole("cell", { name: "shop@example.invalid" }).waitFor();
  await page.getByRole("button", { name: "Try again" }).click();
  await page.getByRole("cell", { name: "Test shop" }).waitFor();
  console.log(
    "Owner and staff directory remained available during a report outage",
  );
  const paid = await browser.newPage({
    baseURL: new URL(page.url()).origin,
    viewport: { width: 390, height: 844 },
  });
  paid.setDefaultTimeout(10000);
  const login = await paid.request.post("/api/login", {
    data: { email: "shop@example.invalid", password },
  });
  assert.equal(login.status(), 200);
  await paid.goto("/settings");
  await paid.getByText("Google Workspace", { exact: true }).click();
  for (const label of ["Main", "Backup"]) {
    await paid.getByLabel("Account label").fill(label);
    await paid.getByLabel("Use this Google account").check();
    await paid.getByLabel("Owner password").fill(password);
    if (label === "Backup") paid.once("dialog", (d) => d.accept());
    await paid.getByText("Generate private script").click();
    await paid.getByText("Cancel setup " + label).waitFor();
  }
  assert.ok(
    await paid.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  );
  await paid.close();
  const r = await page.request.post("/api/action/importProducts", {
    data: {
      tenant: "maple",
      actor: "owner",
      id: randomUUID(),
      input: {
        rows: [
          {
            name: "Test item",
            price: 7.25,
            stock: 4,
            sku: "ITEM",
            barcode: "ITEM-1",
          },
        ],
      },
    },
  });
  assert.equal(r.status(), 200);
  await page.goto("/pos");
  await page.locator(".producttile").first().waitFor();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.context().setOffline(true);
  await page.waitForFunction(() => !navigator.onLine);
  await page.locator(".producttile").first().click();
  await page.getByRole("button", { name: "Checkout", exact: true }).click();
  await page.getByLabel("Cash received (optional)").fill("10");
  await page.getByText("Change due · ₹2.75").waitFor();
  await page.getByRole("button", { name: "Complete sale" }).click();
  await page.getByText("Cash sale saved offline").waitFor();
  await page.context().setOffline(false);
  await waitForSync(async () => {
    const v = await (await page.request.get("/api/data")).json();
    return v.sales?.length === 1 && v.products[0].stock === 3;
  });
  assert.equal((await db.collection("sales").findOne({}))?.total, 725);
  console.log("Offline cash sale, stock and synchronization passed");
  await page.setViewportSize({ width: 389, height: 844 });
  for (const route of [
    "owner/dashboard",
    "owner/businesses",
    "owner/users",
    "owner/subscriptions",
    "owner/analytics",
    "owner/payments",
    "owner/settings",
    "owner/security",
    "owner/audit",
    "owner/notifications",
    "owner/branches",
    "owner/branding",
    "owner/buyers",
    "owner/customers",
    "owner/sessions",
    "owner/history",
    "owner/sales",
    "owner/invoices",
    "owner/checkout",
    "owner/orders",
    "owner/products",
    "owner/returns",
    "owner/events",
    "owner/tickets",
    "owner/bookings",
    "owner/homepage",
    "owner/organizers",
    "owner/jobs",
    "staff",
    "inventory",
    "pos",
    "billing",
    "invoices",
    "events/manage",
    "events/bookings",
    "ticket-scanner",
    "orders",
    "reports",
    "settings",
    "customers",
    "profile",
    "",
    "events",
    "features",
    "solutions",
    "pricing/monthly",
    "pricing/yearly",
    "tickets",
    "business",
    "contact",
    "help",
    "privacy",
    "terms",
    "refund-policy",
    "register",
    "join",
    "signup",
    "phone",
  ]) {
    await page.goto("/" + route);
    await page.waitForFunction(
      () =>
        document.body.innerText.length > 15 &&
        !document.body.innerText.startsWith("Loading") &&
        !document.body.innerText.includes("Loading platform"),
    );
    await page.waitForTimeout(150);
    const width = await page.evaluate(
      () => document.documentElement.scrollWidth,
    );
    if (width > 390) errors.push(route + " overflow " + width);
    console.log("Checked /" + route, width);
  }
  const baseURL = "http://127.0.0.1:" + (server.address() as any).port;
  const shop = await browser.newPage({
    baseURL,
    viewport: { width: 1360, height: 960 },
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const phone = await browser.newPage({
    baseURL,
    viewport: { width: 390, height: 844 },
  });
  for (const client of [shop, phone]) {
    client.setDefaultTimeout(10000);
    client.on("pageerror", (e) => errors.push(e.message));
    client.on("response", (r) => {
      if (r.status() >= 400 && r.status() !== 401)
        errors.push(new URL(r.url()).pathname + " " + r.status());
    });
  }
  await shop.goto("/signup");
  for (const [key, value] of Object.entries({
    name: "Corner Market",
    owner: "Test Owner",
    email: "corner@example.invalid",
    password,
  }))
    await shop.fill("input[name=" + key + "]", value);
  const catalogChoice = shop.getByLabel("Start with 50 grocery products");
  assert.equal(await catalogChoice.isChecked(), false);
  await catalogChoice.check();
  await shop.getByRole("button", { name: "Create business account" }).click();
  await shop.locator(".producttile").first().waitFor();
  assert.equal(await shop.locator(".producttile").count(), 50);
  const account = await (await shop.request.get("/api/data")).json();
  await shop.goto("/inventory");
  const qrDialog = shop.getByRole("dialog");
  const downloadQR = async (name: RegExp) => {
    const file = shop.waitForEvent("download", { timeout: 60000 });
    await qrDialog.getByRole("button", { name }).click();
    const result = await file.catch(async (cause) => {
      const status = await qrDialog.getByRole("status").textContent();
      throw Error("QR export " + name + " failed · " + status, { cause });
    });
    const bytes = await readFile(await result.path());
    await result.delete();
    return bytes;
  };
  const row = shop.locator(".inventory-list tbody tr");
  await row.first().waitFor();
  const originalSize = shop.viewportSize();
  for (const width of [320, 390, 768, 1024, 1250, 1440]) {
    await shop.setViewportSize({width,height:850});
    const fits = await shop.locator(".pagehead").evaluate((header) => {
      const items = [...header.querySelectorAll("button,select,h1")].map(item => item.getBoundingClientRect());
      return items.every((r,i) => r.left >= -1 && r.right <= innerWidth+1 &&
        items.slice(i+1).every(b=>r.right<=b.left || b.right<=r.left || r.bottom<=b.top || b.bottom<=r.top));
    });
    assert.ok(fits, "Inventory toolbar clipped or overlapping at " + width);
  }
  if (originalSize) await shop.setViewportSize(originalSize);
  await row.first().getByRole("button",{name:"Put away"}).click();
  await qrDialog.getByLabel("Shelf or bin").fill("Bin C4");
  await qrDialog.getByLabel("Quantity").fill("2");
  await qrDialog.getByRole("button",{name:/Put away ·/}).click();
  await qrDialog.getByText(/BIN C4 · 2/).waitFor();
  await qrDialog.getByLabel("Close dialog").click();
  await row.first().getByRole("checkbox").check();
  await row.nth(1).getByRole("checkbox").check();
  await shop.getByText("Download selected").click();
  const picked = unzipSync(await downloadQR(/QR codes · SVG/));
  assert.equal(Object.keys(picked).length, 2);
  assert.ok(
    Object.values(picked).every((file) =>
      new TextDecoder().decode(file).includes("<svg"),
    ),
  );
  await qrDialog.getByLabel("Close dialog").click();
  await shop.getByText("Clear selection").click();
  await shop
    .getByPlaceholder("Search inventory")
    .fill(account.products[0].barcode);
  await shop.getByRole("button", { name: "Download QR codes" }).click();
  const scope = qrDialog.getByLabel("Include");
  await scope.selectOption("filtered");
  assert.equal(
    (await downloadQR(/QR codes · PNG/)).subarray(1, 4).toString(),
    "PNG",
  );
  await scope.selectOption("all");
  const pack = unzipSync(await downloadQR(/Download everything/));
  assert.equal(Object.keys(pack).length, 154);
  for (const folder of ["PNG", "SVG", "Labels"]) {
    const file = Object.keys(pack).find((k) =>
      k.startsWith(folder + "/0001-"),
    )!;
    const src =
      "data:image/" +
      (folder === "SVG" ? "svg+xml" : "png") +
      ";base64," +
      Buffer.from(pack[file]).toString("base64");
    const pixels = await shop.evaluate(async (url) => {
      const img = new Image();
      img.src = url;
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 320;
      const ctx = canvas.getContext("2d")!;
      const size = Math.min(img.width, img.height);
      ctx.drawImage(img, 0, 0, size, size, 0, 0, 320, 320);
      return Array.from(ctx.getImageData(0, 0, 320, 320).data);
    }, src);
    assert.equal(
      jsQR(new Uint8ClampedArray(pixels), 320, 320)?.data,
      "item:" + account.products[0].barcode,
    );
  }
  assert.equal(
    (await PDFDocument.load(pack["QR-labels.pdf"])).getPageCount(),
    3,
  );
  assert.equal(
    JSON.parse(new TextDecoder().decode(pack["inventory.json"])).length,
    50,
  );
  assert.ok(pack["inventory.xlsx"].length && pack["inventory.csv"].length);
  await qrDialog.getByLabel("Close dialog").click();
  await shop.setViewportSize({ width: 390, height: 844 });
  await row.first().getByText("QR / download").click();
  await qrDialog.getByText(/₹/).first().waitFor();
  assert.equal(
    (await downloadQR(/Price labels/)).subarray(1, 4).toString(),
    "PNG",
  );
  assert.deepEqual(
    (await (await shop.request.get("/api/data")).json()).products,
    account.products,
  );
  await qrDialog.getByLabel("Close dialog").click();
  await shop.setViewportSize({ width: 1360, height: 960 });
  await shop.goto("/pos");
  console.log(
    "Inventory QR single, selected, filtered and full downloads passed",
  );
  const brand = {
    ...account.tenant.brand,
    upi: "example@bank",
    couponCode: "SAVE",
    couponPercent: 10,
  };
  assert.ok(
    (
      await shop.request.post("/api/settings", {
        data: { name: account.tenant.name, brand },
      })
    ).ok(),
  );
  assert.ok(
    (
      await shop.request.post("/api/action/product", {
        data: {
          id: randomUUID(),
          tenant: account.tenant.id,
          actor: account.user.id,
          input: {
            ...account.products[0],
            regular: 12000,
            price: 10000,
            tax: 1800,
          },
        },
      })
    ).ok(),
  );
  await shop.reload();
  await shop.getByRole("button", { name: "Pair phone" }).click();
  await shop.getByText("Copy pairing link").click();
  const link = await shop.evaluate(() => navigator.clipboard.readText());
  assert.ok(link.startsWith(baseURL + "/phone#"));
  await phone.goto(link);
  // Provide known frames through MediaDevices. Exercise the actual ZXing decoder.
  const feed = async (client: typeof shop, url: string) => {
    await client.evaluate(async (src) => {
      const canvas = document.createElement("canvas");
      canvas.width = 800;
      canvas.height = 600;
      const image = new Image();
      image.src = src;
      await image.decode();
      const context = canvas.getContext("2d")!;
      context.fillStyle = "white";
      context.fillRect(0, 0, 800, 600);
      // Fit the full printed code and quiet zone inside the simulated camera.
      // A high-density ticket PNG is larger than the 800 x 600 video frame.
      const scale = Math.min(1, 740 / image.width, 510 / image.height);
      const w = Math.round(image.width * scale);
      const h = Math.round(image.height * scale);
      const draw = context.drawImage.bind(
        context,
        image,
        Math.floor((800 - w) / 2),
        Math.floor((600 - h) / 2),
        w,
        h,
      ) as () => void;
      draw();
      Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
        configurable: true,
        async value() {
          const stream = canvas.captureStream(12);
          const timer = setInterval(
            () => (stream.active ? draw() : clearInterval(timer)),
            80,
          );
          return stream;
        },
      });
    }, url);
  };
  const barcode = account.products[0].barcode;
  const png = await (
    await import("bwip-js/node")
  ).default.toBuffer({
    bcid: "ean13",
    text: barcode,
    scale: 4,
    height: 20,
    backgroundcolor: "ffffff",
  });
  await feed(phone, "data:image/png;base64," + png.toString("base64"));
  await phone.getByText("Start camera").click();
  await phone.getByText(/sent. Check the register/).waitFor();
  await shop.locator(".cartitem").waitFor();
  await phone.getByLabel(/Barcode, SKU/).fill("item:" + barcode);
  await phone.getByText("Send to register").click();
  await shop.locator(".stepper span").getByText("2", { exact: true }).waitFor();
  await shop.getByText("Disconnect phone").click();
  await shop.getByText("Pair phone", { exact: true }).waitFor();
  await shop.setViewportSize({ width: 390, height: 844 });
  await shop.getByText("Camera / code").click();
  await shop.getByLabel("Code type").selectOption("QR");
  const qr =
    "data:image/png;base64," +
    Buffer.from(
      pack[Object.keys(pack).find((name) => name.startsWith("Labels/0001-"))!],
    ).toString("base64");
  await feed(shop, qr);
  await shop.getByText("Start camera").click();
  await shop.locator(".stepper span").getByText("3", { exact: true }).waitFor();
  await shop.getByLabel("Customer mobile").fill("9876543210");
  await shop.getByLabel("Customer name").fill("A Customer");
  await shop.getByPlaceholder("Coupon code").fill("SAVE");
  await shop.getByText("Apply", { exact: true }).click();
  await shop.getByText("CGST 9%").waitFor();
  await shop.getByText("SGST 9%").waitFor();
  await shop.getByRole("button", { name: "Checkout", exact: true }).click();
  await shop.getByLabel("Payment method").selectOption("UPI");
  await shop.locator("img.qr").first().waitFor();
  await shop.getByText("Customer GSTIN, address & payment reference").click();
  await shop.getByLabel("Billing address and PIN").fill("QA Market Road");
  await shop.getByLabel("UPI reference").fill("TEST-UPI");
  const beforePreview = await (await shop.request.get("/api/data")).json();
  await shop.getByRole("button", { name: "Preview bill" }).click();
  const paper = shop.locator(".bill-draft .taxpaper");
  for (const size of ["58mm", "A4", "80mm"]) {
    await shop.getByLabel("Preview paper size").selectOption(size);
    const text = await paper.innerText();
    assert.match(text, /QA Market Road/);
    assert.match(text, /TEST-UPI/);
    assert.match(text, /318.60/);
    assert.doesNotMatch(text, /9876543210/);
    assert.match(text, /Total paid\s*₹0.00/);
    assert.match(text, /Balance due\s*₹318.60/);
    assert.ok(
      await paper.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    );
    assert.equal(await paper.locator("img.qr").count(), 0);
  }
  const afterPreview = await (await shop.request.get("/api/data")).json();
  assert.deepEqual(beforePreview.products, afterPreview.products);
  assert.deepEqual(beforePreview.sales, afterPreview.sales);
  await shop.getByRole("button", { name: "Back to payment" }).click();
  assert.equal(await shop.getByLabel("UPI reference").inputValue(), "TEST-UPI");
  assert.equal(await shop.getByLabel(/I verified/).isChecked(), false);
  console.log(
    "Unpaid preview, three sizes, preserved stock and UPI confirmation passed",
  );
  await shop.evaluate(() => {
    Object.defineProperties(navigator, {
      canShare: {
        configurable: true,
        value() {
          return true;
        },
      },
      share: {
        configurable: true,
        async value(data: ShareData) {
          const file = data.files![0];
          (window as any).sharedPdf = {
            type: file.type,
            signature: await file.slice(0, 4).text(),
            text: data.text,
          };
        },
      },
    });
  });
  await shop.getByLabel(/I verified/).check();
  await shop.getByText("Complete sale").click();
  await shop.getByText("Transaction details").waitFor();
  assert.equal(
    await shop.getByLabel("WhatsApp mobile").inputValue(),
    "9876543210",
  );
  for (const w of ["58mm", "80mm", "A4"]) {
    await shop.getByLabel("Paper size").selectOption(w);
    const url = await shop.getByText("Download PDF").getAttribute("href");
    assert.ok(url?.endsWith("width=" + w));
    const response = await shop.request.get(url!);
    assert.equal((await response.body()).subarray(0, 4).toString(), "%PDF");
    if (w !== "A4") {
      await shop.locator(".taxpaper img.qr").waitFor();
      await shop.evaluate(() => document.fonts.ready.then(() => true));
      const doc = await PDFDocument.load(
        await shop.pdf({ preferCSSPageSize: true }),
      );
      assert.equal(doc.getPageCount(), 1);
      assert.ok(
        Math.abs((doc.getPage(0).getWidth() * 25.4) / 72 - parseFloat(w)) < 0.5,
      );
    }
    assert.equal(
      await shop
        .locator(".taxpaper")
        .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      true,
    );
  }
  const pdfPath = await shop.getByText("Download PDF").getAttribute("href");
  // A new business has no credentials. Never send to a real provider.
  assert.equal(
    await shop.getByText("Send WhatsApp PDF", { exact: true }).isDisabled(),
    true,
  );
  assert.equal(
    await shop.getByText("Send PDF by email", { exact: true }).isDisabled(),
    true,
  );
  await shop.getByLabel("WhatsApp mobile").fill("9876543210");
  await shop.getByLabel("Email receipt").fill("draft@example.invalid");
  const chat = await shop
    .getByText("Open WhatsApp", { exact: true })
    .getAttribute("href");
  assert.match(chat!, /^https:\/\/wa.me\/919876543210\?text=/);
  const mailto = await shop.getByText("Open email app").getAttribute("href");
  assert.match(decodeURIComponent(mailto!), /^mailto:draft@example.invalid/);
  assert.doesNotMatch(
    decodeURIComponent(chat! + mailto!),
    /attached|api\/public/,
  );
  for (const draft of [chat!, mailto!]) {
    const body = decodeURIComponent(draft);
    assert.match(body, /3 × ₹100.00/);
    assert.match(body, /Total ₹318.60/);
    assert.doesNotMatch(body, /TEST-UPI|QA Market Road/);
  }
  await shop.getByLabel("Include a private PDF link").check();
  assert.ok(
    decodeURIComponent(
      (await shop.getByText("Open email app").getAttribute("href"))!,
    ).includes(pdfPath!),
  );
  await shop.getByLabel("Include a private PDF link").uncheck();
  await shop.getByText("Share PDF and text", { exact: true }).click();
  await shop.waitForFunction(() => !!(window as any).sharedPdf);
  const shared = await shop.evaluate(() => (window as any).sharedPdf);
  assert.equal(shared.type, "application/pdf");
  assert.equal(shared.signature, "%PDF");
  assert.match(shared.text, /Total ₹318.60/);
  assert.doesNotMatch(shared.text, /api\/public|TEST-UPI/);
  const pdf = await shop.request.get(pdfPath!);
  assert.equal((await pdf.body()).subarray(0, 4).toString(), "%PDF");
  const sale = await (await shop.request.get("/api/data")).json();
  assert.equal(sale.customers[0].points, 318);
  assert.equal(sale.sales[0].total, 31860);
  assert.equal(sale.products[0].stock, 21);
  console.log(
    "Business signup, two-device EAN and mobile QR camera checkout, GST, coupon, loyalty, UPI and PDF passed",
  );
  await shop.goto("/staff/owner#receipt-studio");
  await shop
    .getByLabel("Company legal name", { exact: true })
    .fill("Example business");
  await shop.getByText("Add text row").click();
  await shop.getByRole("button", { name: "Move up Custom text" }).click();
  await shop.getByRole("button", { name: "Save template" }).click();
  await shop.getByText("Invoice layout saved for new sales").waitFor();
  await shop.goto("/settings");
  await shop.getByRole("button",{name:"My subscription"}).click();
  await shop.getByRole("link",{name:"Request custom pricing"}).waitFor();
  await shop.getByText("Google Workspace", { exact: true }).click();
  await shop.getByText(/Free does not include Google Workspace/).waitFor();
  assert.equal(await shop.getByText("Generate private script").count(), 0);
  await shop.getByText("Fix “Google sync disconnected”").click();
  await shop.getByText(/A copy has no saved key/).waitFor();
  await shop.getByRole("button", { name: "PDF delivery", exact: true }).click();
  await shop.getByText("Configure WhatsApp Business").click();
  await shop.getByLabel("Phone number ID").waitFor();
  await shop
    .locator(".delivery-panel")
    .getByRole("button", { name: "Email", exact: true })
    .click();
  await shop.getByText("Configure secure email").click();
  await shop.getByLabel("Mail provider").waitFor();
  assert.ok(
    await shop.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  );
  await shop.getByText("Branding", { exact: true }).click();
  console.log("Thermal widths, receipt editor and Workspace settings passed");
  const merchantQr = await (
    await import("qrcode")
  ).default.toBuffer("upi://pay?pa=corner%40bank&pn=Market&am=26.50", {
    width: 380,
  });
  await shop.getByLabel("Read ID from UPI QR image").setInputFiles({
    name: "merchant.png",
    mimeType: "image/png",
    buffer: merchantQr,
  });
  await shop.getByText(/Check the merchant ID/).waitFor();
  assert.equal(
    await shop.getByLabel("Merchant UPI ID").inputValue(),
    "corner@bank",
  );
  await shop.getByText("Save branding").click();
  await shop.getByText("Branding updated").waitFor();
  await shop.goto("/billing");
  await shop.getByRole("button", { name: "New bill" }).click();
  await shop.getByLabel("Customer or business").fill("Test buyer");
  await shop.getByLabel("Description").fill("Delivery");
  await shop.getByLabel("Unit price").fill("100");
  await shop.getByLabel("Product discount (%)").fill("10");
  await shop.getByLabel("Tax %").fill("18");
  await shop.getByLabel("Coupon code").fill("SAVE");
  await shop.getByText("Save bill", { exact: true }).click();
  await shop.getByText("Download PDF").waitFor();
  const [bill] = await (await shop.request.get("/api/studio/bills")).json();
  assert.equal(bill.total, 9558);
  for (const target of ["Open WhatsApp", "Open email app"]) {
    const draft = decodeURIComponent(
      (await shop.getByText(target, { exact: true }).getAttribute("href"))!,
    );
    assert.match(draft, /Delivery/);
    assert.match(draft, /Total ₹95.58/);
    assert.doesNotMatch(draft, /corner@bank|api\/public/);
  }
  assert.equal(
    new URL(bill.document.payment).searchParams.get("pa"),
    "corner@bank",
  );
  assert.equal(new URL(bill.document.payment).searchParams.get("am"), "95.58");
  await phone.goto("/bill/" + bill.token);
  await phone.getByText("Pay in UPI app").waitFor();
  assert.equal(
    await phone.getByText("Pay in UPI app").getAttribute("href"),
    bill.document.payment,
  );
  console.log(
    "Merchant QR import, discounted bill, payment link and disconnected delivery controls passed",
  );
  await shop.route("**/api/studio/register",route=>route.abort(),{times:1});
  await shop.goto("/workspace/bills");
  const ledger=shop.locator(".ledger");
  await ledger.getByText(/Additional billing records are unavailable/).waitFor();
  await ledger.getByText("Test buyer",{exact:true}).waitFor();
  await shop.locator(".pagehead").getByRole("button",{name:"Refresh",exact:true}).click();
  await ledger.getByText(/Additional billing records are unavailable/).waitFor({state:"hidden"});
  const billingButton=(name:string)=>shop.getByRole("button",{name,exact:true});
  await billingButton("Payments").first().click();
  await ledger.getByLabel("Amount (₹)").fill("25.58");
  shop.once("dialog",d=>d.accept());
  await billingButton("Save receipt").click();
  await ledger.locator(".ledger-due strong").filter({hasText:"₹70.00"}).waitFor();
  await phone.reload();
  await phone.getByText("Balance due",{exact:false}).first().waitFor();
  const partialLink=await phone.getByText("Pay in UPI app").getAttribute("href");
  assert.equal(new URL(partialLink!).searchParams.get("am"),"70.00");
  await billingButton("New quotation").click();
  await shop.getByLabel("Customer or business").fill("Harbor Studio");
  await shop.getByLabel("Description").fill("Design");
  await shop.getByLabel("Unit price").fill("175");
  await billingButton("Save quotation").click();
  await billingButton("View quotation").click();
  shop.once("dialog",d=>d.accept());
  await billingButton("Mark accepted").click();
  await shop.getByLabel("Invoice payment terms").selectOption("30");
  shop.once("dialog",d=>d.accept());
  await billingButton("Convert to invoice").click();
  await ledger.locator(".ledger-list").getByText("Harbor Studio").waitFor();
  await billingButton("Expenses").click();
  await ledger.getByLabel("Paid to").fill("Paper merchant");
  await ledger.getByLabel("Amount (₹)").fill("10");
  shop.once("dialog",d=>d.accept());
  await billingButton("Save expense").click();
  await ledger.locator(".ledger-log").getByText("Paper merchant").waitFor();
  await billingButton("Cashbook").click();
  await ledger.locator(".ledger-totals").getByText("₹15.58").waitFor();
  const exportFile=shop.waitForEvent("download");
  await billingButton("Export CSV").click();
  assert.match((await exportFile).suggestedFilename(),/^cashbook-.*\.csv$/);
  await billingButton("Statements").click();
  await ledger.getByLabel("Customer statement").selectOption({index:1});
  await ledger.locator(".ledger-report tbody tr").first().waitFor();
  for(const width of [360,390,768,1360]){
    await shop.setViewportSize({width,height:850});
    assert.ok(await shop.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),"Statement overflow "+width);
  }
  await shop.setViewportSize({width:390,height:844});
  console.log("Bill generator collection, UPI balance, quotes, statements, expenses and cashbook CSV passed");
  await shop.setViewportSize({width:1280,height:840});
  await shop.getByRole("button",{name:"Invite a teammate"}).click();
  await shop.getByLabel("Employee email").waitFor();
  await shop.setViewportSize({width:390,height:844});
  await shop.goto("/settings");
  await shop.getByText("Team", { exact: true }).click();
  await shop.getByText("Invite staff").click();
  await shop.getByLabel("Employee email").fill("clerk@example.invalid");
  await shop.getByText("Create invitation").click();
  await phone.goto(await shop.getByLabel("Invitation link").inputValue());
  await phone.getByLabel("Your name").fill("Clerk");
  await phone
    .getByLabel("Email", { exact: true })
    .fill("clerk@example.invalid");
  await phone.getByLabel(/Password/).fill(password);
  await phone.getByText("Create staff account").click();
  await phone.locator(".producttile").first().waitFor();
  assert.equal(await phone.locator(".producttile").count(), 50);
  assert.equal(await phone.getByText("Edit inventory").count(), 0);
  assert.equal(await phone.getByText("Invite a teammate").count(), 0);
  console.log("Staff invitation, acceptance and restricted POS passed");
  await shop.goto("/events/manage");
  const dialog = shop.getByRole("dialog");
  await shop.getByRole("button", { name: "Create event" }).click();
  await dialog.getByLabel("Event name").fill("Winter Open");
  await dialog.getByLabel("Venue").fill("City Hall");
  const localTime = (offset: number) =>
    new Date(Date.now() + offset - new Date().getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 16);
  await dialog.getByLabel("Start").fill(localTime(-3600000));
  await dialog.getByLabel("End").fill(localTime(3600000));
  await dialog.getByLabel("Short address").fill("winter-open");
  await dialog.getByLabel("Category").fill("Exhibition");
  await dialog.getByLabel("Page theme").selectOption("forest");
  await dialog.getByLabel("Event description").fill("Winter collection");
  await dialog
    .getByLabel("Event poster", { exact: true })
    .setInputFiles("public/programme/hall.jpg");
  await dialog.locator(".preview-body img[src^='data:']").waitFor();
  await dialog
    .getByLabel("Wide banner", { exact: true })
    .setInputFiles("public/programme/design.jpg");
  await dialog
    .locator(".event-preview[data-theme=forest] .preview-banner")
    .waitFor();
  await dialog
    .locator(".event-preview")
    .getByText("Winter collection")
    .waitFor();
  await dialog.getByText("Add question").click();
  await dialog.getByLabel("Question label").fill("Meal");
  await dialog.getByLabel("Answer type").selectOption("select");
  await dialog.getByLabel("Choices").fill("Standard\nVegetarian");
  await dialog.getByLabel("Required").check();
  await dialog.getByRole("button", { name: "Create event" }).click();
  const card = shop.locator("section.card").filter({ hasText: "Winter Open" });
  await card.getByText(/Private · Hidden from homepage/).waitFor();
  await card.getByText("Customize page").click();
  assert.equal(
    await dialog.getByLabel("Short address").inputValue(),
    "winter-open",
  );
  assert.equal(await dialog.getByLabel("Page theme").inputValue(), "forest");
  await dialog.getByLabel("Close dialog").click();
  const isListed = async () => {
    const response = await shop.request.get("/api/portal/programme");
    assert.equal(response.status(), 200);
    return (await response.json()).events.some(
      (e: { name: string }) => e.name === "Winter Open",
    );
  };
  assert.equal(await isListed(), false);
  await shop
    .locator(".pagehead")
    .getByRole("button", { name: "Booking office" })
    .click();
  await shop.getByRole("button", { name: "Edit listing" }).click();
  await dialog.getByLabel("Publish on the booking website").check();
  await dialog.getByRole("button", { name: "Save listing" }).click();
  await shop
    .locator(".listrow")
    .getByText(/Published/)
    .waitFor();
  assert.equal(await isListed(), true);
  await phone.goto("/");
  await phone.locator(".eventrow").getByText("Winter Open").waitFor();
  await phone.locator(".eventrow").getByText("Winter Open").click();
  await phone.waitForURL("**/e/winter-open");
  await phone
    .locator(".detailgrid[data-theme=forest]")
    .getByText("Winter collection")
    .waitFor();
  await phone.locator(".showbanner").waitFor();
  await phone.goto("/");
  await shop.goto("/events/manage");
  await card.getByText("Published on homepage").waitFor();
  await card.getByText("Issue ticket").click();
  await dialog.getByLabel("Ticket holder").fill("Pat Lee");
  await dialog.getByLabel("Meal").selectOption("Vegetarian");
  await dialog.getByLabel("Payment received").selectOption("Cash");
  const issued = shop.waitForResponse((r) => r.url().endsWith("/action/issue"));
  await dialog.getByRole("button", { name: "Issue ticket" }).click();
  const ticket = await (await issued).json();
  await dialog.getByText(ticket.number).waitFor();
  const code = await dialog.locator("img.qr").getAttribute("src");
  await dialog.getByLabel("Close dialog").click();
  await card.getByText("Delete event").click();
  await dialog.getByRole("button", { name: "Delete event" }).click();
  await card.waitFor({ state: "detached" });
  assert.equal(await isListed(), false);
  await shop.getByRole("button", { name: "Deleted events" }).click();
  await card.getByText("Restore event").click();
  await dialog.getByRole("button", { name: "Restore event" }).click();
  await card.waitFor({ state: "detached" });
  assert.equal(await isListed(), false);
  console.log(
    "Private event, publication, mobile homepage, deletion and private restoration passed",
  );
  await phone.goto("/pass/" + ticket.token);
  await phone.getByText(ticket.number).waitFor();
  assert.equal(await phone.getByText("Vegetarian").count(), 0);
  await shop.goto("/ticket-scanner");
  await shop.getByText("Start camera").waitFor();
  await feed(shop, code!);
  await shop.getByText("Start camera").click();
  await shop.getByText("Review ticket").waitFor();
  await shop.getByText("Vegetarian").waitFor();
  await shop.getByText(ticket.number).waitFor();
  const state = async () => (await shop.request.get("/api/data")).json();
  assert.equal((await state()).events[0].admitted, 0);
  await shop.getByText("Confirm entry", { exact: false }).click();
  await shop.getByText(/VALID —/).waitFor();
  assert.equal((await state()).events[0].admitted, 1);
  await shop.getByText("Next scan").click();
  await shop.getByText("Stop camera").click();
  await shop.getByLabel("Scanner or manual input").fill(ticket.token);
  await shop.waitForTimeout(1600);
  await shop.getByText("Verify code").click();
  await shop.getByText("ALREADY SCANNED").waitFor();
  const ev = (await state()).events[0];
  const result = await shop.request.post("/api/action/issue", {
    data: {
      id: randomUUID(),
      actor: account.user.id,
      tenant: account.tenant.id,
      input: {
        event_id: ev.id,
        tier: ev.tiers[0].name,
        holder: "Test offline",
        answers: ["Standard"],
      },
    },
  });
  const second = await result.json();
  await shop.getByText("Next scan").click();
  await shop.getByText("Sync offline pass list").click();
  await shop.getByText(/2 passes saved/).waitFor();
  await shop.context().setOffline(true);
  await shop.waitForFunction(() => !navigator.onLine);
  await shop.getByLabel("Scanner or manual input").fill(second.number);
  await shop.getByText("Verify code").click();
  await shop.getByText("Review ticket").waitFor();
  await shop.getByText(second.number).waitFor();
  await shop.getByText("Cancel", { exact: true }).click();
  await shop.waitForTimeout(1600);
  await shop.getByLabel("Scanner or manual input").fill(second.number);
  await shop.getByText("Verify code").click();
  await shop.getByText("Confirm entry", { exact: false }).click();
  await shop.getByText(/Offline check-in/).waitFor();
  await shop.context().setOffline(false);
  await waitForSync(async () => (await state()).events[0].admitted === 2);
  assert.deepEqual((await state()).products, sale.products);
  await shop.goto("/events/manage");
  await card.getByText("View tickets").click();
  await dialog
    .getByRole("button", { name: "Entered (2)", exact: true })
    .click();
  await dialog.getByText("Gate 1", { exact: true }).first().waitFor();
  await dialog.getByText(/Test Owner.*2 tickets/).waitFor();
  await dialog.getByLabel("Close dialog").click();
  console.log("Grouped online and offline gate entries passed");
  // Isolated app has no delivery worker. Only inspect the confirmed outbox.
  process.env.TENANT_CONNECTIONS = JSON.stringify({
    [account.tenant.id]: {
      SMTP_URL: "smtps://example.invalid",
      MAIL_FROM: "test@example.invalid",
      WA_PHONE_ID: "12345678",
      WA_TOKEN: "local-test",
    },
  });
  await shop.reload();
  await card.getByText("Issue ticket").click();
  await dialog.getByLabel("Ticket holder").fill("Direct email");
  await dialog.getByLabel("Meal").selectOption("Standard");
  await dialog.getByLabel("Delivery").selectOption("Email");
  await dialog.getByLabel("PDF delivery").selectOption("direct");
  await dialog.getByLabel("Recipient").fill("direct@example.invalid");
  const send = dialog.getByRole("button", { name: "Issue and send PDF" });
  shop.once("dialog", (prompt) => prompt.dismiss());
  await send.click();
  assert.equal(
    await db
      .collection("outbox")
      .countDocuments({ "payload.to": "direct@example.invalid" }),
    0,
  );
  shop.once("dialog", (prompt) => prompt.accept());
  await send.click();
  await dialog.getByText(/PDF queued/).waitFor();
  await dialog.getByLabel("Close dialog").click();
  const emailJob = await db
    .collection("outbox")
    .findOne({ "payload.to": "direct@example.invalid" });
  assert.equal(emailJob?.state, "pending");
  assert.equal(emailJob?.kind, "Email");
  const extra = await shop.request.post("/api/action/issue", {
    data: {
      id: randomUUID(),
      actor: account.user.id,
      tenant: account.tenant.id,
      input: {
        event_id: ev.id,
        tier: ev.tiers[0].name,
        holder: "Direct WhatsApp",
        answers: ["Standard"],
      },
    },
  });
  assert.equal(extra.status(), 200);
  await card.getByText("View tickets").click();
  await dialog.getByText("Send PDF or change recipient").click();
  await dialog.getByLabel("Via").selectOption("WhatsApp");
  await dialog.getByLabel("Recipient", { exact: true }).fill("9876543210");
  shop.once("dialog", (prompt) => prompt.accept());
  await dialog.getByText("Send directly via WhatsApp Business").click();
  await dialog.getByText(/PDF queued/).waitFor();
  const waJob = await db
    .collection("outbox")
    .findOne({ "payload.to": "919876543210" });
  assert.equal(waJob?.state, "pending");
  assert.equal(waJob?.kind, "WhatsApp");
  await dialog.getByLabel("Close dialog").click();
  delete process.env.TENANT_CONNECTIONS;
  console.log(
    "Direct ticket email and WhatsApp confirmations and local queue passed",
  );
  console.log(
    "Event form, cash ticket, delete/restore, private pass, camera QR review, confirmation and duplicate denial passed",
  );
  await shop.goto("/inventory");
  await shop.getByText("Scan to add or edit", { exact: true }).click();
  await feed(shop, qr);
  await qrDialog.getByText("Start camera").click();
  await qrDialog.getByText("Edit product", { exact: true }).waitFor();
  assert.equal(
    await qrDialog.getByLabel("Barcode / QR value").inputValue(),
    barcode,
  );
  await qrDialog.getByLabel("Close dialog").click();
  const inventoryScan = shop.getByRole("button", {
    name: "Scan to add or edit",
  });
  await inventoryScan.click();
  await shop.evaluate(() =>
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      configurable: true,
      async value() {
        throw new DOMException("blocked", "NotAllowedError");
      },
    }),
  );
  await qrDialog.getByText("Start camera").click();
  await qrDialog.getByText(/Camera access is blocked/).waitFor();
  await qrDialog.getByLabel("Read product code from image").setInputFiles({
    name: "qr.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      pack[Object.keys(pack).find((name) => name.startsWith("PNG/0001-"))!],
    ),
  });
  await qrDialog.getByText("Edit product", { exact: true }).waitFor();
  await qrDialog.getByLabel("Close dialog").click();
  const newQR = await (
    await import("qrcode")
  ).default.toDataURL("item:00005262", { width: 300 });
  await inventoryScan.click();
  await feed(shop, newQR);
  await qrDialog.getByText("Start camera").click();
  await qrDialog.getByLabel("Product name").waitFor();
  assert.equal(
    await qrDialog.getByLabel("Barcode / QR value").inputValue(),
    "00005262",
  );
  await qrDialog.getByLabel("Product name").fill("Camera test");
  await qrDialog.getByLabel("SKU", { exact: true }).fill("CAM-1");
  await qrDialog.getByLabel(/Selling price/).fill("12.50");
  await qrDialog.getByLabel("Stock on hand").fill("2");
  await qrDialog.getByLabel("Barcode / QR value").fill("");
  await qrDialog.getByText("Scan barcode or QR").click();
  await shop.waitForFunction(
    () =>
      document.querySelector<HTMLInputElement>('[name="barcode"]')?.value ===
      "00005262",
  );
  assert.equal(
    await qrDialog.getByLabel("Product name").inputValue(),
    "Camera test",
  );
  await qrDialog.getByRole("button", { name: "Add product" }).click();
  await qrDialog.waitFor({ state: "hidden" });
  const afterScan = (await state()).products;
  const added = afterScan.find((p: any) => p.sku === "CAM-1");
  assert.equal(added.price, 1250);
  assert.equal(added.barcode, "00005262");
  assert.deepEqual(
    afterScan.filter((p: any) => p.sku !== "CAM-1"),
    sale.products,
  );
  console.log(
    "Camera add/edit, permission recovery and downloaded QR label lookup passed",
  );
  await shop.goto("/scanner");
  await shop.getByLabel("Scanning mode").selectOption("Shelf check");
  await feed(shop, newQR);
  await shop.getByText("Start camera").click();
  await shop.getByText("Add to checkout").click();
  await shop.locator(".cartitem").getByText("Camera test").waitFor();
  console.log("Mobile shelf QR result to checkout passed");
  await shop.goto("/reports");
  const saleRow = shop
    .locator(".tx-table tbody tr")
    .filter({ hasText: sale.sales[0].reference });
  await saleRow.click();
  await dialog.getByText("Return items or start an exchange").click();
  await dialog.getByPlaceholder("0", { exact: true }).fill("1");
  await dialog.getByText("Refund ₹106.20", { exact: true }).waitFor();
  shop.once("dialog", (prompt) => prompt.accept());
  await dialog.getByText("Record return and issue credit note").click();
  await saleRow.getByText("Partially refunded").waitFor();
  await saleRow.click();
  await dialog
    .getByText(/Credit note CN-/)
    .first()
    .waitFor();
  assert.equal((await state()).customers[0].points, 212);
  console.log("Prorated POS return, stock credit and invoice note passed");
  await phone.close();
  await shop.close();
  assert.deepEqual(errors, []);
} finally {
  console.log("Browser errors", errors);
  await browser.close();
  server.close();
  await db.dropDatabase();
  await client.close();
}
