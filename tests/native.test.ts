import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { once } from "node:events";
import { allocate, pick, pending } from "../shared/putAway";

Object.assign(process.env, {
  NODE_ENV: "test",
  ADMIN_EMAIL: "owner@example.invalid",
  ADMIN_PASSWORD: randomUUID(),
  QR_SECRET: randomUUID(),
});

test("put away preserves precision and consumes bins in order", () => {
  const bins = allocate(1, allocate(1, [], "a", 0.11), "A", 0.2);
  assert.equal(pending(1, bins), 0.69);
  assert.deepEqual(pick(allocate(1, bins, "B", 0.12), 0.32), [
    { location: "B", quantity: 0.11 },
  ]);
  assert.throws(() => allocate(1, bins, "C", 0.691));
  assert.throws(() => allocate(1, [], "C", 0.0001));
});

test("workspace login, packages, stock, add-on approvals and renewal", async (t) => {
  const { app } = await import("../server/index");
  const { licenseWindow } = await import("../server/native");
  const { db, client } = (await import("../server/db")).connection();
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.close();
    await db.dropDatabase();
    await client.close();
  });
  const base = "http://127.0.0.1:" + (server.address() as any).port + "/api";
  const day = 86400000;
  for (const [time, status] of [
    [day * 2 + 1, "active"],
    [day * 2, "two-days"],
    [day, "last-day"],
    [0, "expired"],
  ] as const)
    assert.equal(licenseWindow(new Date(time), 0), status);
  let cookie = "";
  async function call(path: string, body?: object, status = 200) {
    const r = await fetch(base + path, {
      method: body ? "POST" : "GET",
      headers: {
        cookie,
        "content-type": "application/json",
        "X-BM-Client": "native",
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const raw = await r.text();
    assert.equal(r.status, status, path + " " + raw.slice(0, 150));
    if (r.headers.has("set-cookie"))
      cookie = r.headers.get("set-cookie")!.split(";")[0];
    return JSON.parse(raw);
  }
  await call("/native/manifest", undefined, 401);
  const cred = { email: "shop@example.invalid", password: randomUUID() };
  await call("/signup", {
    ...cred,
    name: "Test store",
    owner: "Owner",
    starter: true,
  });
  const { user, tenant, products } = await call("/data");
  const target = { id: tenant.id };
  const update = async (values: object) =>
    db.collection("tenants").updateOne(target, { $set: values });
  await update({
    expires: new Date(Date.now() + day * 1.5),
    features: { retail: true, events: false, commerce: false },
  });
  const manifest = () => call("/native/manifest");
  const m = await manifest();
  assert.equal(m.license, "two-days");
  assert.deepEqual(
    m.packages.map((x: any) => x.id),
    ["retail", "studio", "reports"],
  );
  const core = await call("/native/packages/retail");
  assert.equal(
    createHash("sha256").update(JSON.stringify(core)).digest("hex"),
    m.packages[0].sha256,
  );
  await call("/native/packages/google", undefined, 403);
  await call("/native/packages/events", undefined, 403);
  await call("/native/setup", { field: "address", value: "New Street" });
  assert.equal((await manifest()).address, "New Street");
  const p = products[0];
  const lots = () => call("/lots/" + p.id);
  const [lot] = await lots();
  const action = (
    kind: string,
    input: object,
    id = randomUUID(),
    status = 200,
  ) =>
    call(
      "/action/" + kind,
      { actor: user.id, tenant: tenant.id, id, input },
      status,
    );
  const placement = {
    product_id: p.id,
    lot: lot.id,
    location: "Rack 4",
    quantity: 3,
  };
  const requestId = randomUUID();
  await action("putAway", placement, requestId);
  await action("putAway", placement, requestId);
  await action(
    "putAway",
    { ...placement, quantity: lot.quantity },
    randomUUID(),
    400,
  );
  await action(
    "putAway",
    { ...placement, lot: randomUUID() },
    randomUUID(),
    400,
  );
  assert.equal((await lots())[0].bins[0].quantity, 3);
  assert.equal((await lots())[0].quantity, lot.quantity);
  const items = [{ product_id: p.id, qty: 1 }];
  const { total } = await call("/native/quote", { items });
  await action("sale", {
    items,
    payments: [{ method: "Cash", amount: total }],
  });
  assert.equal((await lots())[0].bins[0].quantity, 2);
  await call("/native/request", { request: "Add Google Workspace" });
  await call("/native/packages/google", undefined, 403);
  await update({ plan: "Growth", expires: new Date(Date.now() + day / 2) });
  assert.equal((await manifest()).license, "last-day");
  assert.equal((await call("/native/packages/google")).id, "google");
  await db
    .collection("staff")
    .updateOne(
      { tenant_id: tenant.id, id: user.id },
      { $set: { role: "gate" } },
    );
  await call("/native/packages/retail", undefined, 403);
  await call("/native/request", { request: "Renew" }, 403);
  await db
    .collection("staff")
    .updateOne(
      { tenant_id: tenant.id, id: user.id },
      { $set: { role: "owner" } },
    );
  await update({ expires: new Date(Date.now() - 10000) });
  await call("/native/manifest", undefined, 403);
  cookie = "";
  assert.equal((await call("/login", cred, 403)).renewable, true);
  assert.equal((await call("/login", { ...cred, renew: true })).renewal, true);
  assert.equal(cookie, "");
  assert.equal(
    await db
      .collection("notifications")
      .countDocuments({ "workspaceRequest.tenant": tenant.id }),
    2,
  );
});
