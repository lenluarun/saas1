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
  assert.match(m.journalKey, /^[a-f0-9]{64}$/);
  const plainManifest = await fetch(base + "/native/manifest", {headers:{cookie}});
  assert.equal((await plainManifest.json()).journalKey, undefined);
  assert.match(plainManifest.headers.get("cache-control")!, /no-store/);
  assert.deepEqual(
    m.packages.map((x: any) => x.id),
    ["retail", "studio", "reports"],
  );
  const resource = await fetch(base+"/native/resources/retail",{headers:{cookie}});
  const bytes = Buffer.from(await resource.arrayBuffer());
  assert.equal(bytes.subarray(0,4).toString(),"qres");
  assert.equal(createHash("sha256").update(bytes).digest("hex"),m.packages[0].resourceSha256);
  assert.match(resource.headers.get("cache-control")!,/no-store/);
  await call("/native/resources/events",undefined,403);
  const core = await call("/native/packages/retail");
  assert.equal(
    createHash("sha256").update(JSON.stringify(core)).digest("hex"),
    m.packages[0].sha256,
  );
  await call("/native/packages/google", undefined, 403);
  await call("/native/packages/events", undefined, 403);
  await call("/native/setup", { field: "name", action: "skip" });
  await call("/native/setup", { field: "address", action: "defer" });
  assert.deepEqual((await manifest()).setup, { name: "skip", next: "address", deferred: true });
  await call("/native/setup", { field: "upi", value: "bad" }, 400);
  await call("/native/setup", { field: "address", value: "New Street" });
  assert.deepEqual((await manifest()).setup, { name: "skip", address:"save", next: "footer", deferred: false });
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
  const saleId = randomUUID();
  const sale = await action("sale", {
    items,
    payments: [{ method: "Cash", amount: total }],
  }, saleId);
  // A lost acknowledgement reuses the original operation and stock allocation.
  const replay = await action("sale", {items, payments:[{method:"Cash",amount:total}]}, saleId);
  assert.equal(replay.id,sale.id);
  const period = {since:new Date(Date.now()-86400000).toISOString()};
  assert.equal((await call("/native/hsn",period))[0].total,total);
  assert.equal((await lots())[0].bins[0].quantity, 2);
  const {token} = await call("/tokens/receipt/" + sale.id);
  for (const width of ["58mm","80mm"]) {
    const response = await fetch(base + "/public/receipt/" + token + "?format=escpos&width=" + width);
    assert.equal(response.status,200);
    const job = Buffer.from(await response.arrayBuffer());
    assert.deepEqual([...job.subarray(0,2)],[27,64]);
    assert.deepEqual([...job.subarray(-3)],[29,86,0]);
    assert.ok(job.includes(sale.reference));
  }
  const quote=await call("/native/return-quote",{id:sale.id,items});
  assert.equal(quote.total,total);
  const refund={id:sale.id,items,confirmed:true,amount:quote.total,revision:quote.revision};
  await action("returnItems",{...refund,amount:total+1},randomUUID(),400);
  await action("returnItems",refund);
  await action("returnItems",refund,randomUUID(),400);
  assert.deepEqual(await call("/native/hsn",period),[]);
  const [returned]=await lots();
  assert.equal(returned.quantity,lot.quantity);
  assert.equal(pending(returned.quantity,returned.bins),lot.quantity-2);
  // Same-millisecond receipts must not be skipped at page boundaries.
  const {dayStart}=await import("../server/db");
  const old=dayStart(90),today=dayStart();
  const ist=(at:Date)=>new Date(+at+19800000).toISOString().slice(0,10);
  const range={from:ist(old),through:ist(old)};
  const history=(body:object,status=200)=>call("/native/report-history",body,status);
  const historyReceipt=(id:string)=>({id,reference:id,tenant_id:tenant.id,created_at:old,
    channel:"Retail POS",total:1000,tax:0,subtotal:1000,discount:0,customer:"Shopper"});
  const note=(offset:number,amount:number)=>({created_at:new Date(+today+offset).toISOString(),
    payments:[{method:"Cash",amount}]});
  const seed=Array.from({length:51},(_,i)=>historyReceipt("old-"+String(i).padStart(2,"0")));
  const fixtures=[
    ...seed.slice(1),{...seed[0],credits:[note(-1,50),note(0,20),note(day-1,40),note(day,70)]},
    {...historyReceipt("earlier"),created_at:new Date(+old-1)},
    {...historyReceipt("later"),created_at:new Date(+old+day)},
    {...historyReceipt("disabled"),channel:"Events",credits:[note(0,800)]},
    {...historyReceipt("other"),tenant_id:"another-shop",credits:[note(0,900)]},
    {...historyReceipt("recent"),created_at:dayStart(61),credits:[note(0,10)]},
  ];
  const inserted=await db.collection("sales").insertMany(fixtures);
  const page=await history(range);
  assert.equal(page.tenant,tenant.id);
  assert.equal(page.actor,user.id);
  assert.equal(page.sales.length,50);
  const last=await history({...range,cursor:page.next});
  assert.equal(last.next,null);
  assert.deepEqual([...page.sales,...last.sales].map(r=>r.id),seed.map(r=>r.id));
  const recent=await call("/data");
  assert.equal(recent.reportDay,ist(today));
  assert.deepEqual(recent.lateCreditPayments,[{method:"Cash",amount:60}]);
  assert.ok(!recent.sales.some((r:any)=>r.id.startsWith("old-")));
  assert.ok(recent.sales.some((r:any)=>r.id==="recent"));
  for(const body of [{...range,tenant:"another-shop"},{...range,from:"2026-02-30"},
    {...range,through:ist(dayStart(91))},{...range,through:ist(dayStart(59))},
    {from:ist(dayStart(-1)),through:ist(dayStart(-1))},
    {...range,cursor:{...page.next,at:today.toISOString()}}])await history(body,400);
  await db.collection("sales").deleteMany({_id:{$in:Object.values(inserted.insertedIds)}});
  const role=async(role:string)=>db.collection("staff").updateOne(
    {tenant_id:tenant.id,id:user.id},{$set:{role}},
  );
  await update({features:{retail:false,events:false,commerce:false}});
  assert.equal((await manifest()).journalKey,undefined);
  await action("sale",{},saleId,400);
  await action("putAway",placement,requestId,400);
  await update({features:{retail:true,events:false,commerce:false}});
  assert.equal((await manifest()).journalKey,m.journalKey);
  await role("cashier");
  await call("/native/hsn",period,403);
  await history(range,403);
  assert.equal((await call("/data")).lateCreditPayments,undefined);
  await call("/native/setup",{field:"name",action:"skip"},403);
  await action("putAway",placement,requestId,403);
  await call("/lots/"+p.id,undefined,403);
  await role("floor");
  await action("putAway",{...placement,location:"B-1",quantity:1});
  assert.equal((await lots())[0].bins.length,2);
  await action("receive",{product_id:p.id,batch:"Test",quantity:1,expiry:null},randomUUID(),403);
  await role("owner");
  await action("product",{name:"Weight",sku:"WT",barcode:"WT",category:"Goods",unit:"kg",
    stock:0,reorder:0,price:10000,symbology:"code128",tax:0});
  const kg = (await call("/data")).products.find((item:any)=>item.sku==="WT");
  assert.ok(kg);
  const receipt={product_id:kg.id,batch:"Fractional",quantity:0.4,expiry:null};
  await action("receive",{...receipt,quantity:0.0001},randomUUID(),400);
  await action("receive",receipt);
  await action("receive",{...receipt,quantity:0.1});
  const batch=async()=>(await call("/lots/"+kg.id)).find((l:any)=>l.batch===receipt.batch);
  const r=await batch();
  assert.equal(r.quantity,0.5);
  const race=await Promise.all(["A","B"].map(async location=>{
    const post=await fetch(base+"/action/putAway",{
      method:"POST",headers:{cookie,"content-type":"application/json"},
      body:JSON.stringify({actor:user.id,tenant:tenant.id,id:randomUUID(),input:{
        product_id:kg.id,lot:r.id,location,quantity:0.375,
      }}),
    });
    return post.status;
  }));
  assert.deepEqual(race.sort(),[200,400]);
  assert.equal(pending(r.quantity,(await batch()).bins),0.125);
  const request = await call("/native/request", { request: "Add Google Workspace" });
  await call("/native/packages/google", undefined, 403);
  const shopCookie=cookie;
  const login=await fetch(base+"/login",{method:"POST",headers:{"content-type":"application/json"},
    body:JSON.stringify({email:process.env.ADMIN_EMAIL,password:process.env.ADMIN_PASSWORD})});
  cookie=login.headers.get("set-cookie")!.split(";")[0];
  const overview=await call("/owner/overview?section=businesses");
  assert.ok(overview.pending.some((n:any)=>n.workspaceRequest.id===request.id));
  const approval={...target,approveRequest:request.id,name:tenant.name,monthly_fee:0,
    plan:"Growth",status:"active",features:{retail:true,events:false,commerce:false},
    expires:new Date(Date.now()+day/2).toISOString()};
  await call("/owner/business",approval);
  await call("/owner/business",{...approval,plan:"Free"},400);
  cookie=shopCookie;
  assert.equal((await manifest()).requests[0].status,"approved");
  assert.equal((await manifest()).license, "last-day");
  assert.equal((await call("/native/packages/google")).id, "google");
  await db
    .collection("staff")
    .updateOne(
      { tenant_id: tenant.id, id: user.id },
      { $set: { role: "gate" } },
    );
  await call("/native/packages/retail", undefined, 403);
  await call("/native/resources/retail",undefined,403);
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
  const renewal = await db.collection("notifications").findOne({
    "workspaceRequest.tenant": tenant.id,
    "workspaceRequest.decision": { $exists: false },
  });
  assert.ok(renewal);
  cookie=login.headers.get("set-cookie")!.split(";")[0];
  await call("/owner/business", {
    ...approval, approveRequest:renewal.workspaceRequest.id,
    expires:new Date(Date.now()+day*30).toISOString(),
  });
  cookie="";
  await call("/login",cred);
  const restored=await manifest();
  assert.equal(restored.license,"active");
  assert.equal(restored.journalKey,m.journalKey);
  assert.equal(restored.requests.find((item:any)=>item.id===renewal.workspaceRequest.id).status,"approved");
  assert.equal((await call("/native/packages/retail")).id,"retail");
});
