import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { mkdirSync, mkdtempSync } from "node:fs";
import assert from "node:assert/strict";
import express from "express";
Object.assign(process.env, {
  NODE_ENV: "test",
  ADMIN_EMAIL: "admin@example.invalid",
  ADMIN_PASSWORD: randomUUID(),
  QR_SECRET: randomUUID(),
});
const { app } = await import("../server/index");
app.use(express.static("public"));
const { db, client } = (await import("../server/db")).connection();
const server = app.listen(37127, "127.0.0.1");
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
  mkdirSync(".data", { recursive: true });
  const cwd = mkdtempSync(resolve(".data/native-"));
  console.log("Screens", cwd);
  const program = spawn(resolve(process.argv[2]), ["-platform", "offscreen"], {
    cwd,
    windowsHide: true,
    env: { ...process.env, BM_TEST_PASSWORD: password },
  });
  program.stderr.on("data", (line) => console.log(String(line).slice(0, 220)));
  const timer = setInterval(async () => {
    if (
      await db
        .collection("notifications")
        .findOne({ email: "shop@example.invalid" })
    ) {
      clearInterval(timer);
      await db
        .collection("tenants")
        .updateOne(store, {
          $set: {
            plan: "Growth",
            features: { retail: true, commerce: true, events: true },
            expires: null,
          },
        });
    }
  }, 70);
  const [exit] = await once(program, "exit");
  clearInterval(timer);
  assert.equal(exit, 0);
  assert.equal(await db.collection("sales").countDocuments(), 1);
  assert.equal(
    await db.collection("operations").countDocuments({ kind: "putAway" }),
    1,
  );
  console.log(
    "Native UI passed login, setup, inventory, checkout, plan request, approval sync, compact layout and logout.",
  );
} finally {
  server.close();
  await db.dropDatabase();
  await client.close();
}
