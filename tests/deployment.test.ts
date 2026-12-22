import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { MongoClient } from "mongodb";

test("first owner, staff and buyer sessions, presence, expiry and logout", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "lenlu-deployment-"));
  const code = randomUUID();
  const dbName = "lenlu_test_" + randomUUID().replaceAll("-", "");
  const uri = process.env.MONGODB_TEST_URI;
  process.env.DOTENV_CONFIG_PATH = join(dir, ".env");
  process.env.DATA_DIR = dir;
  process.env.NODE_ENV = "test";
  process.env.DEMO_MODE = "false";
  process.env.SETUP_TOKEN = code;
  delete process.env.ADMIN_EMAIL;
  delete process.env.ADMIN_PASSWORD;
  delete process.env.DATABASE_URL;
  delete process.env.MONGODB_URI;
  if (uri) {
    process.env.MONGODB_URI = uri;
    process.env.MONGODB_DB = dbName;
  }
  const { app } = await import("../server/index");
  const { closeSessions, onlineUsers, readSession } = await import(
    "../server/sessions"
  );
  const { digest } = await import("../server/crypto");
  const { query } = await import("../server/db");
  const server = app.listen(0, "127.0.0.1");
  const client = uri ? new MongoClient(uri) : null;
  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await closeSessions();
    if (client) {
      await client.db(dbName).dropDatabase();
      await client.close();
    }
    await rm(dir, { recursive: true, force: true });
  });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const call = (path: string, body?: object, cookie = "") =>
    fetch("http://127.0.0.1:" + address.port + path, {
      headers: { "Content-Type": "application/json", Cookie: cookie },
      method: body ? "POST" : "GET",
      body: body && JSON.stringify(body),
    });
  const cookie = (r: Response) => r.headers.get("set-cookie")!.split(";")[0];
  assert.equal((await call("/health/ready")).status, 200);
  assert.equal((await (await call("/api/mode")).json()).setup, true);
  const owner = {
    name: "Test store",
    owner: "Store owner",
    email: "owner@example.com",
    password: randomUUID(),
    code,
  };
  assert.equal(
    (await call("/api/setup", { ...owner, code: "invalid" })).status,
    403,
  );
  const setup = await call("/api/setup", owner);
  assert.equal(setup.status, 200);
  const staff = cookie(setup);
  assert.equal((await (await call("/api/mode")).json()).setup, false);
  assert.equal((await call("/api/setup", owner)).status, 400);
  const dashboard = await (await call("/api/agency", undefined, staff)).json();
  assert.equal(dashboard.sessions, uri ? "MongoDB" : "PostgreSQL");
  assert.equal(dashboard.tenants.length, 1);
  assert.equal((await call("/api/presence", {}, staff)).status, 200);
  const roster = await (await call("/api/presence", undefined, staff)).json();
  assert.equal(roster[0].online, true);
  assert.equal((await onlineUsers("other", ["staff/owner"])).size, 0);
  const portal = cookie(
    await call("/api/portal/auth", {
      mode: "register",
      role: "attendee",
      name: "Buyer",
      email: "buyer@example.com",
      password: randomUUID(),
    }),
  );
  assert.equal((await call("/api/portal/presence", {}, portal)).status, 200);
  assert.equal(
    (
      await call(
        "/api/data",
        undefined,
        portal.replace("tm_portal=", "tm_session="),
      )
    ).status,
    401,
  );
  assert.equal((await call("/api/portal/logout", {}, portal)).status, 200);
  assert.equal((await call("/api/portal/presence", {}, portal)).status, 401);
  assert.equal((await call("/api/logout", {}, staff)).status, 200);
  assert.equal((await call("/api/data", undefined, staff)).status, 401);
  const login = await call("/api/login", {
    email: owner.email,
    password: owner.password,
  });
  assert.equal(login.status, 200);
  const token = cookie(login).split("=")[1];
  assert.equal((await readSession("staff", token))?.tenant, "maple");
  if (client) {
    const sessions = client
      .db(dbName)
      .collection<{ _id: string; expires: Date }>("sessions");
    assert.equal(await sessions.countDocuments(), 1);
    assert.ok(
      (await sessions.indexes()).some(
        (i) => i.key.expires && i.expireAfterSeconds === 0,
      ),
    );
    const result = await sessions.updateOne(
      { _id: digest(token) },
      { $set: { expires: new Date(0) } },
    );
    assert.equal(result.matchedCount, 1);
    assert.equal((await query("select * from sessions")).length, 0);
  } else {
    await query(
      "update sessions set expires_at=now()-interval '1 minute' where token=$1",
      [digest(token)],
    );
  }
  assert.equal(await readSession("staff", token, true), null);
  assert.equal((await call("/api/data", undefined, cookie(login))).status, 401);
});
