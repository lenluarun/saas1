import test from "node:test";
import { once } from "node:events";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { PDFDocument } from "pdf-lib";

test("owner and organizer controls, private agreements, seat contention, bank review, withdrawal and promotion lifecycle", async (t) => {
  const email = "operator@example.invalid",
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
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.close();
    await db.dropDatabase();
    await client.close();
  });
  const url = "http://127.0.0.1:" + (server.address() as any).port + "/api/";
  const call = (cookie: string, path: string, body?: object) =>
    fetch(url + path, {
      method: body ? "POST" : "GET",
      headers: { cookie, "content-type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
  const ok = async (cookie: string, path: string, body?: object) => {
    const r = await call(cookie, path, body);
    assert.equal(r.status, 200, path + " " + (r.ok ? "" : await r.text()));
    return r.json();
  };
  const login = async (email: string, cookie = "") => {
    const r = await call(cookie, "login", { email, password });
    assert.equal(r.status, 200);
    return r.headers.get("set-cookie")!.split(";")[0];
  };
  const old = await login(email),
    admin = await login(email, old);
  assert.equal((await call(old, "data")).status, 401);
  assert.equal((await call("prefix-" + admin, "data")).status, 401);
  assert.equal((await call(admin + "; " + admin, "data")).status, 401);
  const merchant = "merchant@example.invalid";
  await ok(admin, "agency", {
    create: true,
    name: "Hall",
    slug: "hall",
    owner: "Organizer",
    email: merchant,
    password,
  });
  const shop = await login(merchant);
  const tenant = (await db.collection("tenants").findOne({ slug: "hall" }))!.id;
  const base = "owner/organizers/" + tenant + "/";
  const ownerInvite = {
    id: tenant,
    email: randomUUID() + "@example.invalid",
    password,
  };
  const grant = "owner/business-owner-invite";
  assert.equal((await call(shop, grant, ownerInvite)).status, 403);
  assert.equal(
    (await call(admin, grant, { ...ownerInvite, id: "maple" })).status,
    403,
  );
  assert.equal(
    (await call(admin, grant, { ...ownerInvite, password: "incorrect" }))
      .status,
    400,
  );
  async function ownerCount() {
    const {tenants}=await ok(admin,"owner/overview?section=businesses");
    return tenants.find((t:any)=>t.id===tenant).ownerCount;
  }
  assert.equal(await ownerCount(),1);
  const invitation = await ok(admin, grant, ownerInvite);
  const accept = {
    invite: invitation.token,
    email: ownerInvite.email,
    password,
    owner: "Additional owner",
  };
  assert.equal(
    (await call("", "signup", { ...accept, email: merchant })).status,
    400,
  );
  await ok("", "signup", accept);
  assert.equal((await call("", "signup", accept)).status, 400);
  assert.equal(await ownerCount(),2);
  const added = await login(accept.email);
  const account = await ok(added, "data");
  assert.equal(account.tenant.id, tenant);
  assert.equal(account.user.role, "owner");
  assert.equal(account.user.agency, false);
  assert.equal((await call(added, "owner/overview")).status, 403);
  assert.equal((await ok(shop, "data")).user.id, "owner");
  assert.equal((await ok(admin, "data?view=owner")).ownerOnly, true);
  await ok(added, "logout", {});
  assert.equal((await call(added, "data")).status, 401);

  assert.equal((await call(shop, base + "listings")).status, 403);
  await ok(shop, "studio/upi", {
    enabled: true,
    vpa: "tickets@bank",
    password,
  });
  const tier = { name: "Pair", price: 10950, capacity: 2, group: 2 };
  const details = {
    name: "Open day",
    venue: "Hall",
    starts_at: new Date(Date.now() - 60000).toISOString(),
    ends_at: new Date(Date.now() + 86400000).toISOString(),
    tiers: [tier],
  };
  const page = {
    category: "Culture",
    slug: "first-show",
    description: "Opening programme",
    theme: "ocean",
    cover: "hall",
    banner: "",
  };
  const action = {
    tenant,
    actor: "owner",
    id: randomUUID(),
    input: { ...details, page },
  };
  const created = await ok(shop, "action/event", action);
  assert.equal((await ok(shop, "action/event", action)).id, created.id);
  assert.equal((await ok("", "portal/programme")).events.length, 0);
  const [saved] = await ok(shop, "studio/listings");
  assert.equal(saved.theme, "ocean");
  assert.equal(saved.slug, page.slug);
  assert.equal(saved.published, false);
  assert.equal((await call("","portal/event-meta/first-show")).status,404);
  assert.equal(
    (await call(shop, "action/event", { ...action, id: randomUUID() })).status,
    409,
  );
  assert.equal((await ok(shop, "studio/listings")).length, 1);
  for (const bad of [
    { theme: "unknown" },
    { slug: "broken url" },
    { cover: "data:image/png;base64,ZmFrZQ==" },
  ]) {
    const input = { ...details, page: { ...page, ...bad } };
    assert.equal(
      (await call(shop, "action/event", { ...action, id: randomUUID(), input }))
        .status,
      400,
    );
  }
  const { id: event } = await ok(admin, base + "manage", {
    kind: "event",
    input: { ...details, page: { ...page, slug: "new-event" }, publish: true },
    requestId: randomUUID(),
  });
  const [published] = (await ok("", "portal/programme")).events;
  assert.equal(published.theme, page.theme);
  assert.equal(published.description, page.description);
  assert.equal(published.slug, "new-event");
  const listing = {
    id: event,
    published: true,
    slug: "open-day",
    category: "Culture",
    description: "Meet the artists.",
    cover: "hall",
    details,
  };
  await ok(shop, "studio/listings", listing);
  const events = (await ok("", "portal/programme")).events;
  assert.equal(events[0].slug, "open-day");
  assert.equal(events[0].tiers[0].available, 1);
  assert.equal(events[0].acceptsUpi, true);
  assert.ok(!JSON.stringify(events).includes("tickets@bank"));
  const { id: second } = await ok(admin, base + "manage", {
    kind: "event",
    input: details,
    requestId: randomUUID(),
  });
  assert.equal(
    (await call(shop, "studio/listings", { ...listing, id: second })).status,
    409,
  );
  const draft = await PDFDocument.create();
  draft.addPage();
  const pdf = Buffer.from(await draft.save()).toString("base64");
  const agreement = {
    action: "save",
    version: 0,
    title: "Hire",
    text: "Terms",
    pdf,
  };
  const { id } = await ok(admin, base + "agreements", agreement);
  assert.equal((await call(shop, "agreements/" + id)).status, 404);
  await ok(admin, base + "agreements", { id, action: "share", version: 1 });
  const file = await call(shop, "agreements/" + id + "?pdf=1");
  assert.equal(file.status, 200);
  assert.equal(Buffer.from(await file.arrayBuffer()).toString("base64"), pdf);
  assert.equal((await call(admin, "agreements/" + id)).status, 404);
  assert.equal(
    (
      await call(admin, base + "agreements", {
        id,
        action: "accept",
        version: 2,
      })
    ).status,
    400,
  );
  await ok(shop, "agreements", { id, action: "accept", version: 2 });
  assert.equal(
    (await call(admin, base + "agreements", { id, ...agreement, version: 3 }))
      .status,
    400,
  );
  const signed = await ok(admin, base + "agreements/" + id);
  assert.equal(signed.state, "accepted");
  assert.deepEqual(
    signed.history.map((e: any) => e.state),
    ["draft", "shared", "accepted"],
  );
  const organizerCopy = await ok(shop, "agreements/" + id);
  assert.deepEqual(
    organizerCopy.history.map((e: any) => e.state),
    ["shared", "accepted"],
  );
  const revisionSource = await ok(shop, "agreements", agreement);
  await ok(shop, "agreements", {...revisionSource, action:"share",version:1});
  const request = {...revisionSource,action:"request",version:2,reason:"Extend booking deadlines"};
  assert.equal((await call(shop,"agreements",request)).status,400);
  await ok(admin,base+"agreements",request);
  assert.equal((await call(admin,base+"agreements",{...revisionSource,action:"accept",version:3})).status,400);
  const revised = await ok(shop,"agreements",{...revisionSource,version:3,action:"revise"});
  const copy = await ok(shop,"agreements/"+revised.id);
  assert.equal(copy.requestedChanges, request.reason);
  assert.equal(copy.replaces,revisionSource.id);
  assert.equal(copy.hasPdf,true);
  assert.equal((await call(admin,base+"agreements/"+revised.id+"?pdf=1")).status,404);
  assert.equal((await ok(admin,base+"agreements/"+revisionSource.id)).state,"archived");
  const buyer = async (name: string) => {
    const r = await call("", "portal/auth", {
      mode: "register",
      role: "attendee",
      name,
      email: name + "@example.invalid",
      password,
    });
    assert.equal(r.status, 200);
    return r.headers.get("set-cookie")!.split(";")[0];
  };
  const buyers = await Promise.all([buyer("amy"), buyer("sam")]);
  const otherDevice = await call("", "portal/auth", {
    mode:"login",role:"attendee",email:"amy@example.invalid",password,
  });
  const extraCookie = otherDevice.headers.get("set-cookie")!.split(";")[0];
  const amy = (await ok(buyers[0],"portal/account")).account;
  assert.equal((await call(buyers[0],"portal/logout-others",{account:randomUUID()})).status,401);
  assert.equal((await ok(buyers[0],"portal/logout-others",{account:amy.id})).count,1);
  assert.equal((await call(extraCookie,"portal/bookings")).status,401);
  assert.equal((await ok(buyers[0],"portal/account")).account.id,amy.id);
  const book = {
    tenant,
    event,
    tier: tier.name,
    quantity: 1,
    method: "upi",
    quotedPrice: tier.price,
  };
  const info={agenda:"Welcome at six",access:"East gate",refunds:"Contact support",contact:"help@example.invalid"};
  const sales={opens:null,closes:null,limit:1};
  const future=new Date(Date.now()+3600000).toISOString();
  await ok(shop,"studio/listings",{...listing,info,sales:{...sales,opens:future},pageVersion:2});
  assert.equal((await call(shop,"studio/listings",{...listing,pageVersion:2})).status,400);
  const meta=await ok("","portal/event-meta/open-day");
  assert.equal(JSON.parse(meta.json).name,details.name);
  assert.match(meta.url,/\/e\/open-day$/);
  assert.deepEqual((await ok("","portal/programme")).events[0].info,info);
  const attempt=(extra:object)=>call(buyers[0],"portal/bookings",{...book,id:randomUUID(),...extra});
  assert.match((await (await attempt({})).json()).error,/not opened/);
  assert.equal((await call(shop,"studio/listings",{...listing,sales:{...sales,opens:future,closes:future}})).status,400);
  await ok(shop,"studio/listings",{...listing,sales:{...sales,closes:new Date(Date.now()-1000).toISOString()}});
  assert.match((await (await attempt({})).json()).error,/closed/);
  await ok(shop,"studio/listings",{...listing,sales});
  assert.match((await (await attempt({quantity:2,names:["A","B"]})).json()).error,/Too many/);
  assert.match((await (await attempt({quotedCurrency:"EUR"})).json()).error,/changed/);
  const outcomes = await Promise.all(
    buyers.map((c) =>
      call(c, "portal/bookings", { ...book, id: randomUUID() }),
    ),
  );
  assert.deepEqual(outcomes.map((r) => r.status).sort(), [200, 400]);
  const winner = outcomes.findIndex((r) => r.ok),
    customer = buyers[winner];
  const booking = await outcomes[winner].json();
  assert.equal(
    (await ok(customer, "portal/bookings", { ...book, id: randomUUID() })).id,
    booking.id,
  );
  const [held] = await ok(customer, "portal/bookings");
  assert.match(held.upi_uri, /tickets%40bank/);
  assert.match(held.upi_uri, /am=109.50/);
  assert.equal((await ok("", "portal/availability"))[0].tiers[0].held, 2);
  assert.equal(
    (
      await call(shop, "studio/listings", {
        ...listing,
        details: { ...details, tiers: [{ ...tier, group: 1, capacity: 1 }] },
      })
    ).status,
    400,
  );
  const ref = { id: booking.id, reference: "123456789012" };
  assert.equal(
    (await call(buyers[1 - winner], "portal/upi-reference", ref)).status,
    400,
  );
  await ok(customer, "portal/upi-reference", ref);
  assert.equal(await db.collection("tickets").countDocuments(), 0);
  const reviewPage = await ok(admin, base+"reconciliation?provider=upi&status=review&search=12345678");
  assert.equal(reviewPage.rows[0].id, booking.id);
  assert.equal(reviewPage.hasMore,false);
  assert.equal((await ok(shop,"studio/reconciliation?search=.%2A")).rows.length,0);
  assert.equal((await ok(shop,"studio/reconciliation?page=1")).rows.length,0);
  assert.equal((await call(shop,"studio/reconciliation?page=-1")).status,400);
  assert.equal((await ok(admin, "studio/reconciliation")).rows.length,0);
  const review = { ...ref, amount: tier.price, decision: "approve" };
  assert.equal(
    (await call(shop, "studio/review", { ...review, amount: 1 })).status,
    400,
  );
  await Promise.all([
    ok(admin, base + "review", review),
    ok(shop, "studio/review", review),
  ]);
  assert.equal(
    await db.collection("payments").countDocuments({ method: "UPI" }),
    1,
  );
  const [paid] = await ok(customer, "portal/bookings");
  assert.equal(paid.state, "paid");
  assert.equal(paid.passes.length, 1);
  assert.equal((await ok("", "portal/availability"))[0].tiers[0].sold, 2);
  const pass = paid.passes[0];
  await ok(admin, base + "pass", { id: pass.id, voidPass: true });
  assert.equal((await ok(shop, "passlist/" + event)).length, 0);
  assert.equal((await ok("", "portal/availability"))[0].tiers[0].available, 1);
  const next = await ok(customer, "portal/bookings", {
    ...book,
    id: randomUUID(),
  });
  await ok(customer, "portal/upi-reference", { ...ref, id: next.id });
  assert.equal(
    (await call(shop, "studio/review", { ...review, id: next.id })).status,
    409,
  );
  assert.equal(
    await db.collection("payments").countDocuments({ method: "UPI" }),
    1,
  );
  await ok(shop, "studio/review", {
    ...review,
    id: next.id,
    decision: "reject",
    note: "Reference already settled",
  });
  const homepage = {
    featured: "open-day",
    title: "This week",
    revision:0, notice:"Read the announcement", noticeHref:"https://example.org/",
    cta:"Start here",defaultService:"events",
    intro: "Choose a show.",
    accent: "#ffdd52",
    label: "Hall",
    hero: "",
  };
  assert.equal((await call(shop, "owner/homepage", homepage)).status, 403);
  assert.equal(
    (
      await call(admin, "owner/homepage", {
        ...homepage,
        featured: "not-published",
      })
    ).status,
    400,
  );
  await ok(admin, "owner/homepage", homepage);
  assert.equal((await call(admin,"owner/homepage",{...homepage,title:"Stale edit"})).status,400);
  assert.equal((await call(admin,"owner/homepage",{...homepage,revision:1,noticeHref:"javascript:alert(1)"})).status,400);
  const editor = await ok(admin, "owner/homepage");
  assert.equal(editor.content.revision,1);
  assert.deepEqual(editor.events, [
    { slug: "open-day", name: "Open day", organizer: "Hall" },
  ]);
  const publicPage = await ok("", "public/homepage");
  assert.equal(publicPage.content.featured, "open-day");
  assert.equal(publicPage.content.notice, homepage.notice);
  assert.equal(publicPage.events, undefined);
  await ok(shop, "studio/listings", { ...listing, published: false });
  assert.equal((await ok("", "public/homepage")).content.featured, undefined);
  await ok(shop, "studio/listings", listing);
  const png =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const banner = {
    title: "Festival",
    placement: "top",
    href: "https://example.org",
    active: true,
    position: 3,
  };
  const pastDate=new Date(Date.now()-60000).toISOString();
  assert.equal((await call(admin,"owner/promotions",{...banner,upload:png,startsAt:future,endsAt:pastDate})).status,400);
  const scheduled=await ok(admin,"owner/promotions",{...banner,upload:png,startsAt:future,endsAt:null});
  assert.equal((await ok("","public/homepage")).promotions.length,0);
  assert.equal((await call("","public/promotions/"+scheduled.id)).status,404);
  await ok(admin,"owner/promotions",{...banner,...scheduled,version:1,startsAt:null,endsAt:pastDate});
  assert.equal((await call("","public/promotions/"+scheduled.id)).status,404);
  await ok(admin,"owner/promotions",{...banner,...scheduled,version:2,startsAt:pastDate,endsAt:future});
  assert.equal((await call("","public/promotions/"+scheduled.id)).status,200);
  await ok(admin,"owner/promotions",{...banner,...scheduled,version:3,remove:true});
  const ad = await ok(admin, "owner/promotions", { ...banner, upload: png });
  const home = await ok("", "public/homepage");
  assert.equal(home.content.title, homepage.title);
  assert.equal(home.promotions[0].id, ad.id);
  assert.equal(home.promotions[0].data, undefined);
  const range = await fetch(url + "public/promotions/" + ad.id, {
    headers: { range: "bytes=0-7" },
  });
  assert.equal(range.status, 206);
  assert.equal((await range.arrayBuffer()).byteLength, 8);
  await ok(admin, "owner/promotions", {
    ...banner,
    ...ad,
    active: false,
    version: 1,
  });
  assert.equal((await call("", "public/promotions/" + ad.id)).status, 404);
  await ok(admin, "owner/promotions", {
    ...banner,
    ...ad,
    remove: true,
    version: 2,
  });
  assert.equal((await ok(admin, "owner/homepage")).promotions.length, 0);
  const features = { events: true, retail: true, commerce: true };
  await ok(admin, "owner/plan", {
    name: "Custom",
    monthly: 12345,
    discount: 12.5,
    annual: 0,
    features,
    trialDays: 3,
    limits: {
      staff: null,
      products: null,
      invoices: null,
      events: null,
      tickets: null,
      branches: null,
    },
  });
  assert.equal(
    (await ok("", "public/plans")).find((p: any) => p.name === "Custom").annual,
    129623,
  );
  await ok(admin, "owner/business", {
    name: "Hall",
    id: tenant,
    plan: "Custom",
    contract: "Festival",
    monthly_fee: 20000,
    annual_discount: 20,
    billing_cycle: "yearly",
    status: "active",
    expires: null,
    features,
  });
  assert.equal((await ok(admin, "owner/overview")).mrr, 16000);
});
