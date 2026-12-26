// Only the standalone web-test target accepts a localhost URL. It links the
// same widget as the desktop EXE but has no access to OGD or personal profiles.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { get } from "node:http";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import express from "express";

// Fail with a diagnostic even if an embedded browser stops processing frames.
let stage = "start database";
setTimeout(() => {
  console.error("Windows comparison timed out during " + stage);
  process.exit(1);
}, 180000).unref();
const requireTest = createRequire(resolve(process.argv[2], "package.json"));
const { MongoMemoryReplSet } = requireTest("mongodb-memory-server-core");
const { PNG } = requireTest("pngjs");
const replica = await MongoMemoryReplSet.create({
  binary: { version: "8.0.12" },
  replSet: { count: 1, storageEngine: "wiredTiger" },
});
const email = "windows@example.invalid";
const password = randomBytes(24).toString("hex");
Object.assign(process.env, {
  MONGODB_TEST_URI: replica.getUri(), NODE_ENV: "test", DEMO_MODE: "false",
  ADMIN_EMAIL: "platform@example.invalid", ADMIN_PASSWORD: randomBytes(24).toString("hex"),
  QR_SECRET: randomBytes(48).toString("hex"),
});
const dir = await mkdtemp(join(tmpdir(), "bm-windows-"));
const results = [];
let client, server, browser, desktop, executable;

async function connect(port, baseURL) {
  let last = "";
  // Use the browser endpoint. A WebView can advertise its target before
  // the first navigation commits, including the initial about:blank page.
  for (let i = 0; i < 180; i++) {
    if (executable.exitCode !== null) throw Error("Test host exited: " + executable.exitCode);
    try {
      if (!desktop) {
        const version = await new Promise((resolve, reject) => {
          const req = get({ host: "127.0.0.1", port, path: "/json/version", timeout: 2000 }, res => {
            let data = "";
            res.on("data", bytes => data += bytes);
            res.on("end", () => {
              try { resolve(JSON.parse(data)); }
              catch { reject(Error("CDP response " + res.statusCode)); }
            });
          });
          req.on("timeout", () => req.destroy(Error("CDP timeout")));
          req.on("error", reject);
        });
        desktop = await chromium.connectOverCDP(version.webSocketDebuggerUrl, {timeout: 10000});
        console.log("Attached to WebView2", desktop.version());
      }
      const pages = desktop.contexts().flatMap(c => c.pages());
      const staff = pages.find(p => p.url().startsWith(baseURL + "/"));
      if (staff) return staff;
      last = "Waiting for page, open targets " + pages.length;
    } catch (e) {
      last = e.message.split("\n")[0];
    }
    if (i % 25 === 10) console.log(last);
    await delay(200);
  }
  throw Error("WebView2 has not opened the test workspace: " + last);
}
async function settle(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    // Offscreen product thumbnails are lazy. Waiting for them all blocks
    // screenshots forever because the register hasn't been scrolled.
    const visible = [...document.images].filter(img => {
      const r = img.getBoundingClientRect();
      return r.top < innerHeight && r.bottom > 0 && r.left < innerWidth && r.right > 0;
    });
    await Promise.race([
      Promise.all(visible.map(img => img.decode().catch(() => {}))),
      new Promise(done => setTimeout(done, 2000)),
    ]);
    await Promise.race([
      new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))),
      new Promise(done => setTimeout(done, 750)),
    ]);
  });
}
async function compare(name, page, reference) {
  stage = "measure " + name;
  await Promise.all([page, reference].map(settle));
  const layout = p => p.evaluate(() => {
    const controls = document.querySelectorAll("h1,h2,label,input,button,a,select,textarea,.card,.topbar,.pagehead");
    return Array.from(controls).filter(node => node.getClientRects().length).map(node => {
      const { x, y, width, height } = node.getBoundingClientRect();
      const s = getComputedStyle(node);
      return [node.tagName, node.getAttribute("name"), x, y, width, height, s.fontFamily,
              s.fontSize, s.fontWeight, s.color, s.backgroundColor, s.borderRadius];
    });
  });
  await delay(250);
  if (name === "inventory") {
    for (const p of [page, reference]) console.log("Inventory table", await p.evaluate(() => {
      const table = document.querySelector(".inventory-list table");
      return [innerWidth, document.documentElement.clientWidth, table?.clientWidth,
              table?.parentElement?.clientWidth, table?.parentElement?.offsetWidth];
    }));
  }
  const [a, b] = await Promise.all([page, reference].map(layout));
  stage = "capture " + name;
  const [left, right] = await Promise.all([page, reference].map((p, i) =>
    p.screenshot({ path: "comparisons/" + name + (i ? "-website" : "-windows") + ".png",
      animations: "disabled", caret: "hide", scale: "css" })));
  const win = PNG.sync.read(left), site = PNG.sync.read(right);
  assert.equal(win.width, site.width);
  assert.equal(win.height, site.height);
  let changed = 0, maxDelta = 0, deltaSum = 0;
  const diff = new PNG({ width: win.width, height: win.height });
  for (let i = 0; i < win.data.length; i += 4) {
    if (win.data.readUInt32LE(i) === site.data.readUInt32LE(i)) continue;
    changed++;
    let delta = 0;
    for (let c = 0; c < 4; c++) delta = Math.max(delta, Math.abs(win.data[i+c] - site.data[i+c]));
    deltaSum += delta;
    maxDelta = Math.max(delta, maxDelta);
    diff.data.writeUInt32LE(0xff2030ff, i);
  }
  if (changed) await writeFile("comparisons/" + name + "-diff.png", PNG.sync.write(diff));
  const sameLayout = JSON.stringify(a) === JSON.stringify(b);
  if (!sameLayout) {
    const i = a.findIndex((control, i) => JSON.stringify(control) !== JSON.stringify(b[i]));
    console.log("First layout difference", JSON.stringify([a.length,b.length,i,a[i],b[i]]));
    await writeFile("comparisons/" + name + "-controls.json", JSON.stringify({ windows: a, website: b }));
  }
  const row = { name, maxDelta, meanDelta: deltaSum / win.width / win.height, width: win.width, height: win.height, controls: a.length,
    sameLayout, changedPixels: changed, totalPixels: win.width * win.height };
  console.log("Visual check", JSON.stringify(row));
  results.push(row);
  await writeFile("comparisons/results.json", JSON.stringify(results, null, 2));
}
try {
  await mkdir("comparisons", { recursive: true });
  const { app } = await import("../server/index.ts");
  const connection = (await import("../server/db.ts")).connection();
  client = connection.client;
  app.use(express.static("dist"));
  app.get("/{*path}", (_req, res) => res.sendFile(resolve("dist/index.html")));
  server = app.listen(0, "127.0.0.1");
  server.once("request", req => console.log("First request to the test site", req.url.split("?")[0]));
  await once(server, "listening");
  const port = server.address().port;
  const baseURL = "http://127.0.0.1:" + port;
  const debug = 37917;
  executable = spawn(resolve("build/web-test.exe"), [String(port), dir], {
    stdio: "inherit",
    env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=" + debug + " --disable-backgrounding-occluded-windows --disable-background-timer-throttling" },
  });
  stage = "connect to WebView2";
  const page = await connect(debug, baseURL);
  assert.ok(page, "Expected embedded staff page");
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("request", r => {
    if (r.headers()["x-bm-client"] || r.url().includes("/api/native/"))
      errors.push("Unexpected private workspace request");
  });
  stage = "start Edge";
  browser = await chromium.launch({ channel: "msedge", headless: false });
  const web = await browser.newPage({ baseURL });
  console.log("Edge / WebView2 versions", browser.version(), desktop.version());
  await web.goto("/staff");
  for (const p of [page, web]) {
    p.setDefaultTimeout(15000);
    await p.getByRole("heading", { name: "Staff sign-in" }).waitFor();
    await p.getByRole("button", { name: "Sign in", exact: true }).waitFor();
  }
  for (const width of [390, 768, 1250]) {
    for (const p of [page, web]) await p.setViewportSize({ width, height: 800 });
    await compare("staff-" + width, page, web);
  }
  const button = page.getByRole("button", { name: "Sign in", exact: true });
  await button.click();
  assert.ok(await page.locator("input[name=email]").evaluate(el => el.validity.valueMissing));
  await page.locator('a[href="/forgot"]').click();
  await page.waitForURL(baseURL + "/forgot");
  await page.goBack();
  await button.waitFor();
  console.log("Staff validation and password recovery navigation passed");

  // Bootstrap a real disposable business using the same signup flow as tests/browser.ts.
  stage = "create disposable account";
  await web.goto("/signup");
  for (const [key, value] of Object.entries({
      name: "Windows Test", owner: "Test Owner", email, password }))
    await web.fill("input[name=" + key + "]", value);
  await web.getByLabel("Start with 50 grocery products").check();
  await web.getByRole("button", { name: "Create business account" }).click();
  await web.locator(".producttile").first().waitFor();
  await connection.db.collection("tenants").updateOne({ name: "Windows Test" },
    { $set: { plan: "Growth", features: { retail: true, commerce: true, events: true } } });
  stage = "sign in on Windows";
  await page.fill("input[name=email]", email);
  await page.fill("input[name=password]", "incorrect-test-password");
  await button.click();
  await page.getByText("Check your credentials").waitFor();
  await page.fill("input[name=password]", password);
  await page.locator("input[name=remember]").check();
  const request = page.waitForResponse(r => r.url() === baseURL + "/api/login");
  await button.click();
  assert.equal((await request).status(), 200);
  await page.locator(".topbar").waitFor();
  await page.reload();
  await page.locator(".topbar").waitFor();
  const cookie = (await page.context().cookies(baseURL)).find(c => c.name === "tm_session");
  assert.ok(cookie?.httpOnly && cookie.expires > Date.now()/1000 + 28 * 86400);
  console.log("Invalid password, real local staff API login, 30-day cookie and reload passed");
  for (const [path, selector] of [
    ["/pos", ".producttile"], ["/inventory", ".inventory-list tbody tr"],
    ["/orders", ".navitem.active"], ["/events/manage", ".navitem.active"],
    ["/events/bookings", ".navitem.active"], ["/customers", ".navitem.active"],
    ["/reports", "main.content h1"], ["/workspace/bills", ".navitem.active"],
    ["/staff/owner#receipt-studio", ".navitem.active"], ["/settings", "main.content h1"],
  ]) {
    for (const p of [page, web]) {
      await p.goto(baseURL + path);
      await p.locator(selector).first().waitFor();
    }
    for (const p of [page, web]) await p.mouse.move(2, 2);
    await compare(path.slice(1).replace(/[/#]/g, "-"), page, web);
  }
  // Exercise the same invitation as the regular website browser suite.
  stage = "invite staff";
  const clerk = "test-cashier@example.invalid";
  const invited = await browser.newPage({ baseURL });
  await web.getByText("Team", { exact: true }).click();
  await web.getByText("Invite staff").click();
  await web.getByLabel("Employee email").fill(clerk);
  await web.getByText("Create invitation").click();
  await invited.goto(await web.getByLabel("Invitation link").inputValue());
  await invited.getByLabel("Your name").fill("Windows Clerk");
  await invited.getByLabel("Email", { exact: true }).fill(clerk);
  await invited.getByLabel(/Password/).fill(password);
  await invited.getByText("Create staff account").click();
  await invited.locator(".producttile").first().waitFor();
  await page.locator("button.account").click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await button.waitFor();
  await page.reload();
  await button.waitFor();
  assert.equal(await page.evaluate(async () => (await fetch("/api/data")).status), 401);
  console.log("Sign-out, reload, session revocation and directory separation passed");
  await page.goto(baseURL + "/staff");
  stage = "cashier checkout";
  await page.fill("input[name=email]", clerk);
  await page.fill("input[name=password]", password);
  await button.click();
  await page.locator(".producttile").first().waitFor();
  assert.equal(await page.locator(".producttile").count(), 50);
  assert.equal(await page.getByText("Edit inventory").count(), 0);
  const snapshot = () => page.evaluate(async () => (await fetch("/api/data")).json());
  const before = await snapshot();
  assert.equal(before.user.role, "cashier");
  await page.locator(".producttile").first().click();
  await page.getByRole("button", { name: "Checkout", exact: true }).click();
  await page.getByRole("button", { name: "Preview bill" }).click();
  for (const size of ["58mm", "80mm", "A4"]) {
    await page.getByLabel("Preview paper size").selectOption(size);
    assert.ok(await page.locator(".bill-draft .taxpaper").evaluate(
      el => el.scrollWidth <= el.clientWidth + 1));
  }
  const preview = await snapshot();
  assert.deepEqual(preview.products, before.products);
  assert.deepEqual(preview.sales, before.sales);
  await page.getByRole("button", { name: "Back to payment" }).click();
  await page.getByRole("button", { name: "Complete sale" }).click();
  await page.waitForFunction(async () => (await (await fetch("/api/data")).json()).sales.length === 1,
    undefined, { timeout: 15000, polling: 500 });
  const after = await snapshot();
  const units = state => state.products.reduce((sum, p) => sum + p.stock, 0);
  assert.equal(units(before) - units(after), 1);
  assert.equal((await (await web.request.get("/api/data")).json()).sales.length, 1);
  console.log("Cashier access, three receipt previews, cash checkout, stock and website readback passed");
  assert.deepEqual(errors, []);
  assert.ok(results.every(r => r.sameLayout), "Control bounds or styles differ. Review the comparison artifact.");
} finally {
  console.log("Closing test services after", stage);
  await browser?.close();
  await desktop?.close();
  executable?.kill();
  server?.close();
  await client?.close();
  await replica.stop({ doCleanup: true, force: true });
}
