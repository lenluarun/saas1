// Only the standalone web-test target accepts a localhost URL. It links the
// same widget as the desktop EXE but has no access to OGD or personal profiles.
import { windowsView } from "./windows-view.mjs";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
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
// Match the paint policy of both test processes. Independently reused tiles
// can round antialiased borders differently, even on the same Edge version.
// These switches do not change installed browser settings or application CSS.
const paintArgs = ["--disable-partial-raster", "--disable-partial-swap"];
let quotationsRepeated = false;
let client, server, browser, executable;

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
// Use the same compositor capture on both sides. Playwright's screenshot
// helper otherwise changes animation and caret styles in the reference only.
async function capturePair(name, page, edge) {
  const method = "Page.captureScreenshot";
  const options = { format: "png", fromSurface: true };
  const shots = await Promise.all([page.command(method, options), edge.send(method, options)]);
  return Promise.all(shots.map(async ({data}, i) => {
    const image = Buffer.from(data, "base64");
    await writeFile("comparisons/" + name + (i ? "-website.png" : "-windows.png"), image);
    return PNG.sync.read(image);
  }));
}
async function compare(name, page, reference, edge) {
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
  const [a, b] = await Promise.all([page, reference].map(layout));
  stage = "capture " + name;
  // Both renderers should be active at capture time. Background windows
  // use different system colors for native scrollbar arrows on Windows.
  const focus = await Promise.all([page, reference].map(p => p.evaluate(() => document.hasFocus())));
  const [win, site] = await capturePair(name, page, edge);
  // Exercise the publisher badge corner again after the next paint. Both
  // full-viewport comparisons must be exact. Never mask or retry a mismatch.
  if (name === "billing-quotations") {
    await Promise.all([page, reference].map(settle));
    const [appAgain, siteAgain] = await capturePair(name + "-repeat", page, edge);
    quotationsRepeated = appAgain.width === siteAgain.width && appAgain.height === siteAgain.height &&
      appAgain.data.equals(siteAgain.data);
    console.log("Repeated Quotations identical", quotationsRepeated);
  }
  assert.equal(win.width, site.width);
  assert.equal(win.height, site.height);
  let changed = 0, maxDelta = 0, deltaSum = 0;
  const bounds = [win.width, win.height, 0, 0];
  const diff = new PNG({ width: win.width, height: win.height });
  for (let i = 0; i < win.data.length; i += 4) {
    if (win.data.readUInt32LE(i) === site.data.readUInt32LE(i)) continue;
    if (!changed) console.log("First differing RGBA", name, win.data.readUInt32BE(i).toString(16),
      site.data.readUInt32BE(i).toString(16));
    changed++;
    const x = i/4 % win.width, y = Math.floor(i/4 / win.width);
    bounds[0] = Math.min(bounds[0], x);
    bounds[1] = Math.min(bounds[1], y);
    bounds[2] = Math.max(bounds[2], x);
    bounds[3] = Math.max(bounds[3], y);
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
  const row = { name, focus, bounds: changed ? bounds : null, maxDelta, meanDelta: deltaSum / win.width / win.height, width: win.width, height: win.height, controls: a.length,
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
  await once(server, "listening");
  const port = server.address().port;
  const baseURL = "http://127.0.0.1:" + port;
  const errors = [], logins = [];
  server.prependListener("request", (req, res) => {
    if (req.headers["x-bm-client"] || req.url.startsWith("/api/native/"))
      errors.push("Unexpected private workspace request");
    if (req.url === "/api/login") res.once("finish", () => logins.push(res.statusCode));
  });
  executable = spawn(resolve("build/web-test.exe"), [String(port), dir], {
    stdio: ["pipe", "pipe", "inherit"],
    env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: paintArgs.join(" ") },
  });
  stage = "connect to WebView2";
  const page = windowsView(executable, baseURL);
  await page.ready("/staff");
  stage = "start Edge";
  browser = await chromium.launch({ channel: "msedge", headless: false, args: paintArgs });
  const web = await browser.newPage({ baseURL });
  console.log("Edge / WebView2 versions", browser.version(), await page.evaluate(() => navigator.userAgent));
  const edge = await web.context().newCDPSession(web);
  await edge.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.command("Emulation.setFocusEmulationEnabled", { enabled: true });
  await web.goto("/staff");
  web.setDefaultTimeout(15000);
  await web.getByRole("heading", { name: "Staff sign-in" }).waitFor();
  const submit = "main.login button[type=submit], main.login button.primary";
  await page.wait(submit);
  await page.until(() => page.evaluate(() => document.querySelector("h1")?.textContent === "Staff sign-in"), "staff heading");
  for (const width of [390, 768, 1250]) {
    for (const p of [page, web]) await p.setViewportSize({ width, height: 800 });
    await compare("staff-" + width, page, web, edge);
  }
  await page.click(submit);
  assert.ok(await page.evaluate(() => document.querySelector("input[name=email]").validity.valueMissing));
  await page.click('a[href="/forgot"]');
  await page.ready("/forgot");
  await page.wait(".bm-security input[name=email]");
  await web.goto("/forgot");
  await web.locator(".bm-security input[name=email]").waitFor();
  await compare("forgot-password", page, web, edge);
  for (const p of [page, web]) await p.goto(baseURL + "/owner");
  await page.wait("main.login input[name=password]:enabled");
  await web.locator("main.login input[name=password]:enabled").waitFor();
  assert.equal(await page.evaluate(() => document.querySelector("h1").textContent), "Owner sign-in");
  await compare("platform-sign-in", page, web, edge);
  await page.goto(baseURL + "/staff");
  await page.wait(submit);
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
  await page.click(submit);
  await page.until(() => page.evaluate(() => document.body.innerText.includes("Check your credentials")), "rejected login");
  await page.fill("input[name=password]", password);
  await page.click("input[name=remember]");
  await page.click(submit);

  await page.wait(".topbar");
  await page.reload();
  await page.wait(".topbar");
  assert.deepEqual(logins, [401, 200]);
  const { cookies } = await page.command("Network.getCookies", { urls: [baseURL + "/"] });
  const cookie = cookies.find(c => c.name === "tm_session");
  assert.ok(cookie?.httpOnly && cookie.expires > Date.now()/1000 + 28 * 86400);
  console.log("Invalid password, real local staff API login, 30-day cookie and reload passed");
  for (const [path, selector] of [
    ["/pos", ".producttile"], ["/grocery/inventory", ".inventory-list tbody tr"],
    ["/fulfilment/orders", ".navitem.active"], ["/events/manage", ".navitem.active"],
    ["/events/bookings", ".navitem.active"], ["/staff/owner#customers", ".navitem.active"],
    ["/staff/owner#reports", "main.content h1"], ["/workspace/bills", ".ledger-tabs button:enabled"],
    ["/staff/owner#receipt-studio", ".navitem.active"], ["/staff/owner#settings", "main.content h1"],
  ]) {
    for (const p of [page, web]) {
      await p.goto(baseURL + path);
      if (p === page) await page.wait(selector);
      else await web.locator(selector).first().waitFor();
      await p.evaluate(() => document.activeElement?.blur());
      assert.equal(await p.evaluate(() => location.pathname + location.hash), path);
    }
    await web.mouse.move(2, 2);
    await compare(path.slice(1).replace(/[/#]/g, "-"), page, web, edge);
    if (path === "/workspace/bills") {
      for (const name of ["Quotations", "Statements", "Expenses", "Cashbook"]) {
        for (const p of [page, web]) {
          await p.evaluate(label => {
            const button = [...document.querySelectorAll(".ledger-tabs button")]
              .find(b => b.textContent.trim() === label);
            if (!button || button.disabled) throw Error("Missing billing tab " + label);
            button.click();
            button.blur();
          }, name);
          await settle(p);
          assert.equal(await p.evaluate(() =>
            document.querySelector('.ledger-tabs [aria-current="page"]')?.textContent), name);
          assert.equal(await p.evaluate(() => !!document.querySelector(".ledger [role=alert]")), false);
        }
        await compare("billing-" + name.toLowerCase(), page, web, edge);
      }
    }
    if (path === "/pos") {
      // Exercise the actual scrollbar via pointer events. DOM scrolling alone
      // would miss a style change that removed the button's hit target.
      const mouse = (type, extra = {}) => page.command("Input.dispatchMouseEvent",
        { type, x: 1242, y: 790, ...extra });
      assert.equal(await page.evaluate(() => innerWidth - document.documentElement.clientWidth), 15);
      await mouse("mousePressed", { button: "left", buttons: 1, clickCount: 1 });
      await mouse("mouseReleased", { button: "left", buttons: 0, clickCount: 1 });
      await page.until(() => page.evaluate(() => scrollY > 0), "scrollbar down button");
      await mouse("mouseMoved", { x: 2, y: 2 });
      await delay(400);
      await page.evaluate(() => scrollTo(0, 0));
      await page.until(() => page.evaluate(() => scrollY === 0), "register at top");
      for (const p of [page, web]) {
        await p.setViewportSize({ width: 1250, height: 900 });
        await p.evaluate(() => document.querySelector("button.theme").click());
      }
      await compare("pos-dark", page, web, edge);
      for (const p of [page, web]) {
        assert.equal(await p.evaluate(() => document.documentElement.dataset.theme), "dark");
        await p.evaluate(() => document.querySelector("button.theme").click());
        await p.setViewportSize({ width: 1250, height: 800 });
      }
    }
  }
  // Exercise the same invitation as the regular website browser suite.
  stage = "invite staff";
  await page.click("button","Invite a teammate");
  await page.wait('[role="dialog"] input[name=email]');
  await page.click('[aria-label="Close dialog"]');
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
  await page.click("button.account");
  await page.click("button", "Sign out");
  await page.wait(submit);
  await page.reload();
  await page.wait(submit);
  assert.equal(await page.evaluate(async () => (await fetch("/api/data")).status), 401);
  console.log("Sign-out, reload, session revocation and directory separation passed");
  await page.goto(baseURL + "/staff");
  stage = "cashier checkout";
  await page.wait(submit);
  await page.fill("input[name=email]", clerk);
  await page.fill("input[name=password]", password);
  await page.click(submit);
  await page.wait(".producttile");
  assert.equal(await page.evaluate(() => document.querySelectorAll(".producttile").length), 50);
  assert.equal(await page.evaluate(() => document.body.innerText.includes("Edit inventory")), false);
  const snapshot = () => page.evaluate(async () => (await fetch("/api/data")).json());
  const before = await snapshot();
  assert.equal(before.user.role, "cashier");
  assert.equal(await page.evaluate(() => document.body.innerText.includes("Invite a teammate")), false);
  await page.click(".producttile");
  await page.click("button", "Checkout");
  await page.click("button", "Preview bill");
  for (const size of ["58mm", "80mm", "A4"]) {
    await page.fill('[aria-label="Preview paper size"]', size);
    await page.wait(".bill-draft .taxpaper");
    assert.ok(await page.evaluate(() => { const el = document.querySelector(".bill-draft .taxpaper"); return el.scrollWidth <= el.clientWidth + 1; }));
  }
  const preview = await snapshot();
  assert.deepEqual(preview.products, before.products);
  assert.deepEqual(preview.sales, before.sales);
  await page.click("button", "Back to payment");
  await page.click("button", "Complete sale");
  await page.until(async () => (await snapshot()).sales.length === 1, "cash sale");
  const after = await snapshot();
  const units = state => state.products.reduce((sum, p) => sum + p.stock, 0);
  assert.equal(units(before) - units(after), 1);
  assert.equal((await (await web.request.get("/api/data")).json()).sales.length, 1);
  console.log("Cashier access, three receipt previews, cash checkout, stock and website readback passed");
  // Enroll the disposable business owner from the website. The Windows
  // client must honor the very same factor and the server's session rules.
  stage = "two-factor sign-in";
  const { otp } = await import("../server/security.ts");
  const enrollment = await web.request.post("/api/security/enroll", { data: { current: password } });
  assert.ok(enrollment.ok(), "Owner enrollment failed");
  const authenticator = otp((await enrollment.json()).key);
  const verified = await web.request.post("/api/security/verify", {
    data: { current: password, code: authenticator.generate() },
  });
  assert.ok(verified.ok(), "Factor confirmation failed");
  await page.click("button.account");
  await page.click("button", "Sign out");
  await page.wait(submit);
  await page.goto(baseURL + "/staff");
  await page.fill("input[name=email]", email);
  await page.fill("input[name=password]", password);
  await page.click(submit);
  await page.until(() => page.evaluate(() => document.body.innerText.includes("Enter your authenticator")), "factor required");
  await page.fill("input[name=code]", authenticator.generate());
  await page.click(submit);
  await page.wait(".topbar");
  assert.equal((await snapshot()).user.role, "owner");
  await page.click("button.account");
  await page.click("button", "Sign out");
  await page.wait(submit);
  assert.equal(await page.evaluate(async () => (await fetch("/api/data")).status), 401);
  console.log("Website two-factor enrollment, Windows challenge, authenticator sign-in and sign-out passed");
  assert.deepEqual(errors, []);
  assert.ok(quotationsRepeated, "The repeated Quotations capture differs");
  assert.ok(results.every(r => r.changedPixels === 0), "Pixels differ. Review the comparison artifact.");
  assert.ok(results.every(r => r.sameLayout), "Control bounds or styles differ. Review the comparison artifact.");
} finally {
  console.log("Closing test services after", stage);
  await browser?.close();
  executable?.stdin.end();
  executable?.kill();
  if (server?.listening) {
    const closed = once(server, "close");
    server.close();
    server.closeAllConnections();
    await closed;
  }
  await client?.close();
  await replica.stop({ doCleanup: true, force: true });
}
