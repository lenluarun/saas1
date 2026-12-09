import {
  randomUUID,
  randomBytes,
  createHmac,
  timingSafeEqual,
} from "node:crypto";
import express, { type Request, type Response } from "express";
import { z } from "zod";
import { query, transaction, audit, type Query } from "./db";
import { digest, seal, hashPassword, checkPassword } from "./crypto";
import { invoiceNumber } from "./invoices";
import { connections, configFor } from "./integrations";
import { demo } from "./seed";
import { notify } from "./live";
const role = z.enum(["attendee", "business"]);
const accountFields = "a.id,a.name,a.email,a.company,a.role";
const cookieName = "tm_portal";
const day = 86400000;
const site = () =>
  (
    process.env.PUBLIC_BASE_URL ||
    "http://localhost:" + (process.env.PORT || 3000)
  ).replace(/\/$/, "");
function cookie(req: Request) {
  return (
    /\btm_portal=([a-f0-9]{64})\b/.exec(req.get("cookie") || "")?.[1] || ""
  );
}
async function account(req: Request) {
  return (
    await query(
      "select " +
        accountFields +
        " from portal_sessions s join portal_accounts a on a.id=s.account_id where s.token=$1 and s.expires_at>now()",
      [digest(cookie(req))],
    )
  )[0];
}
async function signIn(res: Response, id: string) {
  const token = randomBytes(32).toString("hex");
  await query(
    "insert into portal_sessions(token,account_id,expires_at) values($1,$2,now()+interval '12 hours')",
    [digest(token), id],
  );
  await query(
    "update portal_accounts set last_login=now(),last_seen=now() where id=$1",
    [id],
  );
  res.cookie(cookieName, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 12 * 3600000,
  });
  res.json({ ok: true });
}
export const reservedCount =
  "select coalesce(sum(quantity*admit),0)::int n from bookings where event_id=$1 and tier=$2 and state='reserved' and (provider='stripe' or expires_at>now())";
const details = `select b.id,b.tenant_id,b.event_id,b.tier,b.quantity,b.unit_price,b.currency,b.state,b.provider,b.passes,b.created_at,b.checkout_url,b.invoice_id,e.name,e.venue,e.starts_at,e.ends_at,b.expires_at from bookings b join events e on e.tenant_id=b.tenant_id and e.id=b.event_id`;
export async function settleBooking(
  q: Query,
  t: string,
  id: string,
  provider: string,
) {
  const [b] = await q("select * from bookings where id=$1 for update", [id]);
  if (!b || b.provider !== provider)
    throw Error("Payment does not match the reservation");
  if (b.state === "paid") return;
  if (
    b.state !== "reserved" ||
    (provider === "demo" && +new Date(b.expires_at) <= Date.now())
  )
    throw Error("Reservation expired");
  const [e] = await q("select * from events where id=$1 for update", [
    b.event_id,
  ]);
  const seller = b.seller,
    buyer = b.buyer;
  const passes = [];
  for (let i = 0; i < b.quantity; i++) {
    const passId = randomUUID(),
      token = seal({ p: "entry", t, id: passId, exp: +new Date(e.ends_at) });
    await q(
      "insert into tickets(tenant_id,event_id,id,tier,admit,recipient,digest,holder) values($1,$2,$3,$4,$5,$6,$7,$8)",
      [
        t,
        e.id,
        passId,
        b.tier,
        b.admit,
        buyer.email,
        digest(token),
        buyer.names?.[i] || buyer.name,
      ],
    );
    passes.push({
      id: passId,
      token,
      admit: b.admit,
      holder: b.buyer.names?.[i] || b.buyer.name,
    });
  }
  const price = b.unit_price,
    total = price * b.quantity,
    sku = "pass-" + digest(e.id + "/" + b.tier).slice(0, 20),
    item = e.name + " · " + b.tier,
    ref = await invoiceNumber(q, t);
  await q(
    "insert into products(tenant_id,id,name,sku,barcode,symbology,category,price,stock,reorder,catalog_kind) values($1,$2,$3,$2,$2,'code128','Event pass',$4,0,0,'ticket') on conflict(tenant_id,id) do nothing",
    [t, sku, item, price],
  );
  await q(
    "insert into sales(tenant_id,id,reference,customer,channel,subtotal,discount,tax,total,cashier,seller,loyalty_claimed) values($1,$2,$3,$4,'Events',$5,0,0,$5,'Online booking',$6,true)",
    [t, id, ref, buyer.company || buyer.name, total, JSON.stringify(seller)],
  );
  await q("insert into sale_lines values($1,$2,$3,$4,$5,$6,0,0,0,$7)", [
    t,
    id,
    sku,
    b.quantity,
    item,
    price,
    total,
  ]);
  await q("insert into payments values($1,$2,$3,$4)", [
    t,
    id,
    provider === "demo"
      ? "Demo payment"
      : provider === "free"
        ? "Complimentary"
        : "Card",
    total,
  ]);
  await q(
    "update bookings set state='paid',passes=$2,invoice_id=$1 where id=$1",
    [id, JSON.stringify(passes)],
  );
  if (connections(t).Email && !buyer.email.endsWith("@demo.invalid"))
    await q(
      "insert into outbox(tenant_id,id,kind,payload) values($1,$2,'Email',$3)",
      [
        t,
        randomUUID(),
        JSON.stringify({
          to: buyer.email,
          subject: e.name + " · Your tickets",
          message: passes
            .map(
              (p, i) => "Pass " + (i + 1) + " — " + site() + "/pass/" + p.token,
            )
            .join("\n"),
        }),
      ],
    );
  if (connections(t).Accounting)
    await q(
      "insert into outbox(tenant_id,id,kind,payload) values($1,$2,'Accounting',$3)",
      [
        t,
        randomUUID(),
        JSON.stringify({ type: "ticket.sale", id, ref, total }),
      ],
    );
  await audit(q, t, b.account_id, "booking.paid", id);
}
export async function bookingWebhook(req: Request, res: Response) {
  const raw = req.body as Buffer;
  let event: any;
  try {
    event = JSON.parse(raw.toString());
  } catch {
    return res.sendStatus(400);
  }
  const session = event.data?.object,
    id = session?.client_reference_id;
  if (typeof id !== "string" || id.length > 64) return res.sendStatus(204);
  const [b] = await query(
    "select * from bookings where id=$1 and provider='stripe'",
    [id],
  );
  if (!b) return res.sendStatus(204);
  const secret =
    configFor(b.tenant_id).STRIPE_BOOKING_SECRET ||
    configFor(b.tenant_id).STRIPE_WEBHOOK_SECRET;
  const h = (req.get("stripe-signature") || "").split(","),
    ts = h.find((x) => x.startsWith("t="))?.slice(2) || "";
  if (
    !secret ||
    !/^\d+$/.test(ts) ||
    Math.abs(Date.now() / 1000 - Number(ts)) > 300
  )
    return res.sendStatus(401);
  const mac = createHmac("sha256", secret)
    .update(ts + ".")
    .update(raw)
    .digest("hex");
  if (
    !h.some((x) => {
      const sig = Buffer.from(x.slice(3));
      return (
        x.startsWith("v1=") &&
        sig.length === mac.length &&
        timingSafeEqual(sig, Buffer.from(mac))
      );
    })
  )
    return res.sendStatus(401);
  if (b.checkout_id && session.id !== b.checkout_id) return res.sendStatus(409);
  if (event.type === "checkout.session.expired") {
    await transaction(b.tenant_id, (q) =>
      q(
        "update bookings set state='expired' where id=$1 and state='reserved'",
        [id],
      ),
    );
    return res.sendStatus(204);
  }
  if (
    event.type !== "checkout.session.completed" ||
    session.payment_status !== "paid"
  )
    return res.sendStatus(204);
  if (
    session.amount_total !== b.quantity * b.unit_price ||
    session.currency !== b.currency.toLowerCase()
  )
    return res.sendStatus(409);
  await transaction(b.tenant_id, (q) =>
    settleBooking(q, b.tenant_id, id, "stripe"),
  );
  void notify(b.tenant_id);
  res.sendStatus(204);
}
export async function seedProgramme() {
  if (!demo) return;
  await transaction(null, async (q) => {
    const [record] = await q(
      "select 1 from event_listings where tenant_id='maple' limit 1",
    );
    if (record) return;
    const rows = [
      [
        "ev1",
        "Winter Makers Market",
        "Orchard Hall",
        "Markets",
        "Meet independent makers, browse small-batch goods and discover local studios under one roof.",
        "market",
      ],
      [
        "design-week",
        "Form & Function",
        "Concrete House",
        "Design",
        "A day of architecture talks and open studio sessions with independent designers.",
        "design",
      ],
      [
        "after-hours",
        "After Hours Assembly",
        "Studio 04",
        "Music",
        "An evening of electronic music, live sets and conversations with the artists.",
        "music",
      ],
    ];
    for (const [i, r] of rows.entries()) {
      if (i)
        await q(
          "insert into events(tenant_id,id,name,venue,starts_at,ends_at,tiers) values('maple',$1,$2,$3,$4,$5,$6) on conflict do nothing",
          [
            r[0],
            r[1],
            r[2],
            new Date(Date.now() + i * 8 * day),
            new Date(Date.now() + (i * 8 + 1) * day),
            JSON.stringify([
              {
                name: "General Admission",
                price: i === 1 ? 3200 : 2400,
                capacity: 120,
                group: 1,
              },
              {
                name: "Studio Pass",
                price: i === 1 ? 7500 : 5800,
                capacity: 40,
                group: 1,
              },
            ]),
          ],
        );
      await q(
        "insert into event_listings(tenant_id,event_id,category,description,cover,published) select 'maple',id,$2,$3,$4,true from events where tenant_id='maple' and id=$1 on conflict do nothing",
        [r[0], r[3], r[4], r[5]],
      );
    }
  });
}
export function bookingRoutes() {
  const r = express.Router(),
    attempts = new Map<string, { n: number; end: number }>();
  r.get("/programme", async (_req, res) => {
    const events = await query(
      `select e.id,e.tenant_id,e.name,e.venue,e.starts_at,e.ends_at,e.tiers,l.category,l.description,l.cover,t.name organizer,coalesce(t.brand->>'currency','INR') currency from events e join event_listings l on (e.tenant_id,e.id)=(l.tenant_id,l.event_id) join tenants t on t.id=e.tenant_id where l.published and (t.features->>'events')::boolean and e.ends_at>now() order by e.starts_at,e.name`,
    );
    res.json({ events, demo });
  });
  r.get("/account", async (req, res) =>
    res.json({ account: (await account(req)) || null, demo }),
  );
  r.post("/presence", async (req, res) => {
    const rows = await query(
      "update portal_sessions set seen=now() where token=$1 and expires_at>now() returning account_id",
      [digest(cookie(req))],
    );
    if (!rows.length) return res.sendStatus(401);
    await query("update portal_accounts set last_seen=now() where id=$1", [
      rows[0].account_id,
    ]);
    res.json({ ok: true });
  });
  r.post("/logout", async (req, res) => {
    await query("delete from portal_sessions where token=$1", [
      digest(cookie(req)),
    ]);
    res.clearCookie(cookieName, { path: "/" });
    res.json({ ok: true });
  });
  r.post("/auth", async (req, res) => {
    const a = z
      .object({
        mode: z.enum(["register", "login", "demo"]),
        role,
        name: z.string().trim().max(100).optional(),
        company: z.string().trim().max(160).optional(),
        email: z.string().email().max(250).optional(),
        password: z.string().max(128).optional(),
      })
      .parse(req.body);
    const key = req.ip || "",
      now = Date.now();
    if (attempts.size > 1000)
      for (const [k, v] of attempts) if (v.end <= now) attempts.delete(k);
    const prev = attempts.get(key);
    const rate = prev && prev.end > now ? prev : { end: now + 900000, n: 0 };
    if (++rate.n > 35)
      return res.status(429).json({ error: "Try again in 15 minutes" });
    attempts.set(key, rate);
    if (a.mode === "demo") {
      if (!demo) return res.status(403).json({ error: "Demo disabled" });
      const id = randomUUID();
      await query("insert into portal_accounts values($1,$2,$3,$4,$5,$6)", [
        id,
        a.role,
        id + "@demo.invalid",
        a.role === "business" ? "Jordan Lee" : "Alex Park",
        a.role === "business" ? "Field Studio" : "",
        await hashPassword(randomUUID() + randomUUID()),
      ]);
      return signIn(res, id);
    }
    if (!a.email || !a.password) throw Error("Enter an email and password");
    if (a.mode === "register") {
      if (
        a.password.length < 12 ||
        !a.name ||
        (a.role === "business" && !a.company)
      )
        throw Error(
          "Enter your details and a password of at least 12 characters",
        );
      const id = randomUUID();
      await query("insert into portal_accounts values($1,$2,$3,$4,$5,$6)", [
        id,
        a.role,
        a.email.toLowerCase(),
        a.name,
        a.company || "",
        await hashPassword(a.password),
      ]);
      return signIn(res, id);
    }
    const [row] = await query(
      "select id,password from portal_accounts where role=$1 and email=$2",
      [a.role, a.email.toLowerCase()],
    );
    if (!row || !(await checkPassword(a.password, row.password)))
      return res.status(401).json({ error: "Email or password is incorrect" });
    return signIn(res, row.id);
  });
  r.use(async (req, res, next) => {
    const a = await account(req);
    if (!a) return res.status(401).json({ error: "Sign in to book tickets" });
    res.locals.buyer = a;
    next();
  });
  r.get("/bookings", async (_req, res) => {
    const buyer = res.locals.buyer,
      rows = await query(
        details + " where b.account_id=$1 order by b.created_at desc",
        [buyer.id],
      );
    const received = await query(
      details +
        " join pass_claims pc on pc.booking_id=b.id and pc.tenant_id=b.tenant_id where pc.claimed_by=$1 order by b.created_at desc",
      [buyer.id],
    );
    const booked = rows.map((b) => ({
      ...b,
      state:
        b.provider === "demo" &&
        b.state === "reserved" &&
        +new Date(b.expires_at) <= Date.now()
          ? "expired"
          : b.state,
      passes: b.passes.map((p: any) =>
        p.claimedBy
          ? { id: p.id, admit: p.admit, holder: p.holder, assigned: true }
          : p,
      ),
      receipt: b.invoice_id
        ? seal({
            t: b.tenant_id,
            id: b.invoice_id,
            p: "receipt",
            exp: Date.now() + 365 * day,
          })
        : null,
    }));
    for (const b of new Map(received.map((b) => [b.id, b])).values()) {
      const passes = b.passes
        .filter((p: any) => p.claimedBy === buyer.id)
        .map((p: any) => ({
          id: p.id,
          token: p.token,
          admit: p.admit,
          holder: p.holder,
        }));
      booked.push({
        ...b,
        quantity: passes.length,
        passes,
        unit_price: 0,
        checkout_url: null,
        receipt: null,
        received: true,
      });
    }
    res.json(booked);
  });
  r.post("/share", async (req, res) => {
    const a = res.locals.buyer;
    if (a.role !== "business") throw Error("Business account required");
    const v = z
        .object({ id: z.string().uuid(), ticket: z.string().uuid() })
        .parse(req.body),
      [booking] = await query(
        "select tenant_id from bookings where id=$1 and account_id=$2 and state='paid'",
        [v.id, a.id],
      );
    if (!booking) throw Error("Booking unavailable");
    const token = randomBytes(32).toString("base64url");
    await transaction(booking.tenant_id, async (q) => {
      const [b] = await q(
          "select passes from bookings where id=$1 for update",
          [v.id],
        ),
        p = b.passes.find((p: any) => p.id === v.ticket);
      if (!p || p.claimedBy) throw Error("Pass is unavailable for transfer");
      const [t] = await q("select used_at from tickets where id=$1", [p.id]);
      if (t.used_at) throw Error("Pass is already used");
      await q(
        "insert into pass_claims(tenant_id,ticket_id,booking_id,digest) values($1,$2,$3,$4) on conflict(tenant_id,ticket_id) do update set digest=excluded.digest",
        [booking.tenant_id, p.id, v.id, digest(token)],
      );
    });
    res.json({ path: "/claim/" + token });
  });
  r.post("/claim", async (req, res) => {
    const buyer = res.locals.buyer;
    if (buyer.role !== "attendee")
      throw Error("Sign in with an attendee account");
    const token = z.string().min(32).max(100).parse(req.body.token),
      hash = digest(token),
      [v] = await query(
        "select tenant_id,booking_id,ticket_id from pass_claims where digest=$1",
        [hash],
      );
    if (!v) throw Error("This invitation is unavailable");
    await transaction(v.tenant_id, async (q) => {
      const [b] = await q("select * from bookings where id=$1 for update", [
          v.booking_id,
        ]),
        [claim] = await q(
          "select * from pass_claims where digest=$1 for update",
          [hash],
        );
      if (!claim) throw Error("Invitation was replaced");
      if (claim.claimed_by === buyer.id) return;
      if (claim.claimed_by) throw Error("Invitation was already claimed");
      const [ticket] = await q(
        "select t.used_at,e.ends_at from tickets t join events e on (e.tenant_id,e.id)=(t.tenant_id,t.event_id) where t.id=$1 for update of t",
        [v.ticket_id],
      );
      if (ticket.used_at || +new Date(ticket.ends_at) <= Date.now())
        throw Error("This pass can no longer be transferred");
      const pass = b.passes.find((p: any) => p.id === v.ticket_id);
      pass.token = seal({
        t: v.tenant_id,
        id: pass.id,
        p: "entry",
        exp: +new Date(ticket.ends_at),
      });
      pass.claimedBy = buyer.id;
      pass.holder = buyer.name;
      await q(
        "update tickets set digest=$2,recipient=$3,holder=$4 where id=$1",
        [pass.id, digest(pass.token), buyer.email, buyer.name],
      );
      await q("update bookings set passes=$2 where id=$1", [
        b.id,
        JSON.stringify(b.passes),
      ]);
      await q("update pass_claims set claimed_by=$2 where digest=$1", [
        hash,
        buyer.id,
      ]);
      await audit(q, v.tenant_id, buyer.id, "pass.claimed", pass.id);
    });
    res.json({ ok: true });
  });
  r.post("/bookings", async (req, res) => {
    const a = res.locals.buyer,
      v = z
        .object({
          id: z.string().uuid(),
          tenant: z.string().max(100),
          event: z.string().max(100),
          tier: z.string().max(250),
          quantity: z.number().int().min(1).max(20),
          names: z.array(z.string().trim().min(1).max(100)).max(20).optional(),
        })
        .parse(req.body);
    const names = v.names || (v.quantity === 1 ? [a.name] : []);
    if (names.length !== v.quantity)
      throw Error("Enter a name for every ticket");
    const [tenant] = await query(
      "select name,brand,features from tenants where id=$1",
      [v.tenant],
    );
    if (!tenant?.features.events) throw Error("Ticketing is unavailable");
    const b = await transaction(v.tenant, async (q) => {
      const [event] = await q(
        "select e.*,l.published from events e join event_listings l on l.event_id=e.id and l.tenant_id=e.tenant_id where e.id=$1 for update of e",
        [v.event],
      );
      if (!event || !event.published || +new Date(event.ends_at) <= Date.now())
        throw Error("Event is unavailable");
      const tier = event.tiers.find((x: any) => x.name === v.tier);
      if (!tier) throw Error("Unknown pass type");
      const [old] = await q("select * from bookings where id=$1", [v.id]);
      if (old) {
        if (
          old.account_id !== a.id ||
          old.tier !== tier.name ||
          old.event_id !== v.event ||
          old.quantity !== v.quantity ||
          JSON.stringify(old.buyer.names || [old.buyer.name]) !==
            JSON.stringify(names)
        )
          throw Error("Booking reference is in use");
        return old;
      }
      const [used] = await q(
          "select coalesce(sum(admit),0)::int n from tickets where event_id=$1 and tier=$2",
          [v.event, tier.name],
        ),
        [held] = await q(reservedCount, [v.event, tier.name]);
      if (used.n + held.n + v.quantity * tier.group > tier.capacity)
        throw Error("Not enough places remain for this booking");
      const cfg = configFor(v.tenant),
        provider =
          tier.price === 0
            ? "free"
            : cfg.STRIPE_KEY &&
                (cfg.STRIPE_BOOKING_SECRET || cfg.STRIPE_WEBHOOK_SECRET)
              ? "stripe"
              : demo
                ? "demo"
                : null;
      if (!provider)
        throw Error("The organizer has not connected event payments");
      const [row] = await q(
        "insert into bookings(tenant_id,id,account_id,event_id,tier,quantity,admit,unit_price,currency,state,provider,expires_at,buyer,seller) values($1,$2,$3,$4,$5,$6,$7,$8,$9,'reserved',$10,now()+interval '45 minutes',$11,$12) returning *",
        [
          v.tenant,
          v.id,
          a.id,
          v.event,
          v.tier,
          v.quantity,
          tier.group,
          tier.price,
          tenant.brand.currency || "INR",
          provider,
          JSON.stringify({ ...a, names }),
          JSON.stringify({ name: tenant.name, brand: tenant.brand }),
        ],
      );
      if (provider === "free") {
        await settleBooking(q, v.tenant, row.id, "free");
        row.state = "paid";
      }
      return row;
    });
    if (b.state === "expired") throw Error("Start a new booking");
    if (b.state === "paid" || b.provider === "demo" || b.checkout_url)
      return res.json({
        id: b.id,
        provider: b.provider,
        state: b.state,
        url: b.checkout_url,
      });
    const portal = a.role === "business" ? "/business" : "/tickets",
      returnUrl = site() + portal + "?booking=" + b.id;
    const form = new URLSearchParams({
      mode: "payment",
      "payment_method_types[0]": "card",
      success_url: returnUrl,
      cancel_url: returnUrl,
      client_reference_id: b.id,
      customer_email: a.email,
      "line_items[0][price_data][currency]": b.currency.toLowerCase(),
      "line_items[0][price_data][product_data][name]":
        b.tier + " · event admission",
      "line_items[0][price_data][unit_amount]": String(b.unit_price),
      "line_items[0][quantity]": String(b.quantity),
      expires_at: String(Math.floor(+new Date(b.expires_at) / 1000)),
    });
    const response = await fetch(
      "https://api.stripe.com/v1/checkout/sessions",
      {
        method: "POST",
        headers: {
          Authorization: "Bearer " + configFor(b.tenant_id).STRIPE_KEY,
          "Idempotency-Key": b.id,
        },
        body: form,
        signal: AbortSignal.timeout(12000),
      },
    );
    if (!response.ok) {
      if (response.status === 400)
        await transaction(b.tenant_id, (q) =>
          q(
            "update bookings set state='expired' where id=$1 and state='reserved' and checkout_id is null",
            [b.id],
          ),
        );
      throw Error("Checkout could not start. Please try again.");
    }
    const result: any = await response.json();
    await transaction(b.tenant_id, (q) =>
      q("update bookings set checkout_id=$2,checkout_url=$3 where id=$1", [
        b.id,
        result.id,
        result.url,
      ]),
    );
    res.json({
      id: b.id,
      provider: b.provider,
      state: b.state,
      url: result.url,
    });
  });
  r.post("/demo-payment", async (req, res) => {
    if (!demo) return res.status(403).json({ error: "Demo disabled" });
    const [b] = await query(
      "select tenant_id,id from bookings where id=$1 and account_id=$2 and provider='demo'",
      [z.string().uuid().parse(req.body.id), res.locals.buyer.id],
    );
    if (!b) throw Error("Booking unavailable");
    await transaction(b.tenant_id, (q) =>
      settleBooking(q, b.tenant_id, b.id, "demo"),
    );
    void notify(b.tenant_id);
    res.json({ ok: true });
  });
  return r;
}
