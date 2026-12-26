// Only the standalone web-test target accepts a localhost URL. It links the
// same widget as the desktop EXE but has no access to OGD or personal profiles.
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

async function connect(port) {
  const debug = "http://127.0.0.1:" + port;
  for (let i = 0; i < 150; i++) {
    if (executable.exitCode !== null) throw Error("Test host exited: " + executable.exitCode);
    const ready = await fetch(debug + "/json/list").then(r => r.json()).catch(() => []);
    if (ready.some(t => t.type === "page" && t.url.startsWith("http://127.0.0.1:")))
      return chromium.connectOverCDP(debug);
    await delay(200);
  }
  throw Error("WebView2 has not opened the test workspace");
}
async function settle(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].map(img => img.decode().catch(() => {})));
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
  });
}
async function compare(name, page, reference) {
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
  const [a, b] = await Promise.all([page, reference].map(layout));
  const [left, right] = await Promise.all([page, reference].map((p, i) =>
    p.screenshot({ path: "comparisons/" + name + (i ? "-website" : "-windows") + ".png",
      animations: "disabled", caret: "hide", scale: "css" })));
  const win = PNG.sync.read(left), site = PNG.sync.read(right);
  assert.equal(win.width, site.width);
  assert.equal(win.height, site.height);
  let changed = 0;
  for (let i = 0; i < win.data.length; i += 4)
    if (win.data.readUInt32LE(i) !== site.data.readUInt32LE(i)) changed++;
  const sameLayout = JSON.stringify(a) === JSON.stringify(b);
  const row = { name, width: win.width, height: win.height, controls: a.length,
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
  const debug = 37917;
  executable = spawn(resolve("build/web-test.exe"), [String(port), dir], {
    stdio: "inherit",
    env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=" + debug },
  });
  desktop = await connect(debug);
  const page = desktop.contexts()[0].pages().find(p => p.url().startsWith(baseURL));
  assert.ok(page, "Expected embedded staff page");
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("request", r => {
    if (r.headers()["x-bm-client"] || r.url().includes("/api/native/"))
      errors.push("Unexpected private workspace request");
  });
  browser = await chromium.launch({ channel: "msedge", headless: false });
  const web = await browser.newPage({ baseURL });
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
  await web.goto("/signup");
  for (const [key, value] of Object.entries({
      name: "Windows Test", owner: "Test Owner", email, password }))
    await web.fill("input[name=" + key + "]", value);
  await web.getByLabel("Start with 50 grocery products").check();
  await web.getByRole("button", { name: "Create business account" }).click();
  await web.locator(".producttile").first().waitFor();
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
    ["/reports", "main.content h1"], ["/settings", "main.content h1"],
  ]) {
    for (const p of [page, web]) {
      await p.goto(baseURL + path);
      await p.locator(selector).first().waitFor();
    }
    await compare(path.slice(1), page, web);
  }
  await page.locator("button.account").click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await button.waitFor();
  await page.reload();
  await button.waitFor();
  assert.equal(await page.evaluate(async () => (await fetch("/api/data")).status), 401);
  assert.deepEqual(errors, []);
  console.log("Sign-out, reload, session revocation and directory separation passed");
  assert.ok(results.every(r => r.sameLayout), "Control bounds or styles differ. Review the comparison artifact.");
} finally {
  await browser?.close();
  await desktop?.close();
  executable?.kill();
  server?.close();
  await client?.close();
  await replica.stop();
}
