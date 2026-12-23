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
const { db, client } = await import("../server/db");
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || "/usr/bin/chromium",
});
app.use(express.static("dist"));
app.get("/{*path}", (_req, res) =>
  res.sendFile(path.resolve("dist/index.html")),
);
const server = app.listen(0, "127.0.0.1");
await once(server, "listening");
const page = await browser.newPage({
  baseURL: "http://127.0.0.1:" + (server.address() as any).port,
  viewport: { width: 1280, height: 850 },
});
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("response", (r) => {
  if (r.status() >= 500)
    errors.push(new URL(r.url()).pathname + " " + r.status());
});
try {
  await page.route("**/api/portal/programme", (route) =>
    route.fulfill({ status: 503, json: { error: "Service unavailable" } }),
  );
  await page.goto("/");
  await page.getByRole("link", { name: "Explore features" }).waitFor();
  await page
    .getByText("The event programme is temporarily unavailable.")
    .waitFor();
  await page.unroute("**/api/portal/programme");
  assert.deepEqual(errors.splice(0), ["/api/portal/programme 503"]);
  await page.getByRole("button", { name: "Try again" }).click();
  await page.getByText("Upcoming events").waitFor();
  await page.route("**/api/mode", (route) =>
    route.fulfill({ json: { demo: false, setup: false, available: false } }),
  );
  await page.goto("/owner");
  await page.getByRole("button", { name: "Check connection" }).waitFor();
  assert.equal(await page.locator("input[name=password]").isDisabled(), true);
  await page.unroute("**/api/mode");
  await page.getByRole("button", { name: "Check connection" }).click();
  console.log("Programme and login recovery passed");
  await page.fill("input[name=email]", email);
  await page.fill("input[name=password]", password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForSelector(".bm-metrics");
  await page.reload();
  await page.waitForSelector(".bm-metrics");
  await page.getByLabel("Switch theme").click();
  await page.waitForSelector("html[data-theme=dark]");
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
  await page.getByRole("button", { name: "Complete sale" }).click();
  await page.getByText("Cash sale saved offline").waitFor();
  await page.context().setOffline(false);
  await page.waitForFunction(async () => {
    const v = await fetch("/api/data").then((r) => r.json());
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
    "pricing",
    "tickets",
    "business",
    "contact",
    "help",
    "privacy",
    "terms",
    "refund-policy",
    "register",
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
  assert.deepEqual(errors, []);
} finally {
  console.log("Browser errors", errors);
  await browser.close();
  server.close();
  await db.dropDatabase();
  await client.close();
}
