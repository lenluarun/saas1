import { salesPhase, eventMetadata } from "../shared/eventPage";
import { upiUri } from "../shared/model";
import { stageTicket, buyerDelivery } from "./dispatch";
import { newCode, codeFields, validateAnswers } from "./tickets";
import { ip, limited } from "./security";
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
import { notify, notifyProgramme, programmeStream } from "./live";
import {
  createSession,
  sessions,
  readSession,
  revokeSession,
  sessionLifetime,
  cookieToken,
  sessionOptions,
} from "./sessions";
const role = z.enum(["attendee", "business"]);

const cookieName = "tm_portal";
const day = 86400000;
const site = () =>
  (
    process.env.PUBLIC_BASE_URL ||
    "http://localhost:" + (process.env.PORT || 3000)
  ).replace(/\/$/, "");
function cookie(req: Request) {
  return cookieToken(req.get("cookie"), cookieName);
}
async function account(req: Request) {
  const identity = await readSession("portal", cookie(req));
  if (!identity) return null;
  return (
    await query.find(
      "portal_accounts",
      { id: identity.user },
      {},
      "id name email company role",
    )
  )[0];
}
async function signIn(res: Response, id: string) {
  const token = await createSession({ kind: "portal", tenant: null, user: id });
  await query.change(
    "portal_accounts",
    { id: id },
    { $set: { last_login: new Date(), last_seen: new Date() } },
  );
  await revokeSession("portal", cookie(res.req));
  res.cookie(cookieName, token, {
    ...sessionOptions("portal"),
    maxAge: sessionLifetime,
  });
  res.json({ ok: true });
}
export async function settleBooking(
  q: Query,
  t: string,
  id: string,
  provider: string,
) {
  const [b] = await q.find("bookings", { id: id });
  if (!b || b.provider !== provider)
    throw Error("Payment does not match the reservation");
  if (b.state === "paid") return;
  if (provider === "upi" && (!b.upi_ref || b.verified_upi !== b.upi_ref))
    throw Error("Bank verification required");
  if (
    b.state !== "reserved" ||
    (provider === "demo" && +new Date(b.expires_at) <= Date.now())
  )
    throw Error("Reservation expired");
  const [e] = await q.find("events", { id: b.event_id });
  const seller = b.seller,
    buyer = b.buyer;
  const passes = [];
  for (let i = 0; i < b.quantity; i++) {
    const passId = randomUUID(),
      code = newCode(),
      token = seal({ p: "entry", t, id: passId, exp: +new Date(e.ends_at) });
    await q.insert("tickets", {
      tenant_id: t,
      event_id: e.id,
      id: passId,
      tier: b.tier,
      admit: b.admit,
      recipient: buyer.email,
      issued_at: new Date(),
      buyerName: buyer.name,
      bookingId: b.id,
      payment: provider,
      ...codeFields(code),
      digest: digest(token),
      answers: b.answers?.[i] || [],
      holder: buyer.names?.[i] || buyer.name,
    });
    if (!buyer.email.endsWith("@demo.invalid"))
      await stageTicket(q, t, passId, "Email", buyer.email, "waiting");
    passes.push({
      code,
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
  await q.ensureTicketProduct("products", {
    tenant_id: t,
    id: sku,
    name: item,
    sku: sku,
    barcode: sku,
    symbology: "code128",
    category: "Event pass",
    price: price,
    stock: 0,
    reorder: 0,
    catalog_kind: "ticket",
  });
  await q.insert("sales", {
    tenant_id: t,
    id: id,
    reference: ref,
    customer: buyer.company || buyer.name,
    channel: "Events",
    subtotal: total,
    discount: 0,
    tax: 0,
    total: total,
    cashier: "Online booking",
    seller: seller,
    loyalty_claimed: true,
  });
  await q.insert("sale_lines", {
    tenant_id: t,
    sale_id: id,
    product_id: sku,
    qty: b.quantity,
    name: item,
    price: price,
    tax: 0,
    discount: 0,
    tax_amount: 0,
    total: total,
  });
  await q.insert("payments", {
    tenant_id: t,
    sale_id: id,
    ref: b.upi_ref || b.checkout_id,
    method:
      provider === "upi"
        ? "UPI"
        : provider === "demo"
          ? "Demo payment"
          : provider === "free"
            ? "Complimentary"
            : "Card",
    amount: total,
  });
  await q.change(
    "bookings",
    { id: id },
    {
      $set: {
        state: "paid",
        paid_at: new Date(),
        passes: passes,
        invoice_id: id,
      },
    },
  );
  if ((await connections(t)).Accounting)
    await q.insert("outbox", {
      tenant_id: t,
      id: randomUUID(),
      kind: "Accounting",
      payload: { type: "ticket.sale", id, ref, total },
    });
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
  const [b] = await query.find("bookings", { id: id, provider: "stripe" });
  if (!b) return res.sendStatus(204);
  const secret =
    (await configFor(b.tenant_id)).STRIPE_BOOKING_SECRET ||
    (await configFor(b.tenant_id)).STRIPE_WEBHOOK_SECRET;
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
  const expired = event.type === "checkout.session.expired";
  if (
    !expired &&
    (![
      "checkout.session.completed",
      "checkout.session.async_payment_succeeded",
    ].includes(event.type) ||
      session.payment_status !== "paid")
  )
    return res.sendStatus(204);
  if (
    (expired && session.payment_status === "paid") ||
    !(await applyStripe(b, session, expired))
  )
    return res.sendStatus(409);
  notifyProgramme();
  void notify(b.tenant_id);
  res.sendStatus(204);
}
export async function seedProgramme() {
  if (!demo) return;
  await transaction(null, async (q) => {
    const [record] = await q.find("event_listings", { tenant_id: "maple" });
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
        await q.insert("events", {
          tenant_id: "maple",
          id: r[0],
          name: r[1],
          venue: r[2],
          starts_at: new Date(Date.now() + i * 8 * day),
          ends_at: new Date(Date.now() + (i * 8 + 1) * day),
          tiers: [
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
          ],
        });
      await q.insert("event_listings", {
        tenant_id: "maple",
        event_id: r[0],
        category: r[3],
        description: r[4],
        cover: r[5],
        published: true,
      });
    }
  });
}
export function bookingRoutes() {
  const r = express.Router();
  r.get("/live", programmeStream);
  r.get("/availability", async (_req, res) => {
    const events = await query.programme(true);
    res.json(
      events.map(({ id, tenant_id, tiers }) => ({ id, tenant_id, tiers })),
    );
  });
  r.get("/programme", async (_req, res) => {
    const events = await query.programme();
    res.json({ events, demo });
  });
  r.get("/event-meta/:slug", async (req,res)=>{
    const slug=req.params.slug;
    if(!/^[a-z0-9-]{3,100}$/.test(slug)) return res.sendStatus(404);
    const [row]=await query.find("event_listings",{slug,published:true},{},"tenant_id event_id");
    if(!row&&!/^[a-z0-9-]+--[a-f0-9]{12}$/.test(slug))return res.sendStatus(404);
    // Legacy generated links can predate persisted slugs. Always verify the
    // current listing, tenant, parent plan and end time in the public query.
    const candidate=row|| (await query.programme(true,true)).find(e=>e.slug===slug);
    if(!candidate)return res.sendStatus(404);
    const target={tenant_id:candidate.tenant_id,id:candidate.event_id||candidate.id};
    const event=(await query.programme(false,false,target)).find(e=>e.slug===slug);
    if(!event)return res.sendStatus(404);
    res.json(eventMetadata(event,site()+"/e/"+slug));
  });
  r.get("/methods/:tenant/:event", async (req, res) => {
    const [listing] = await query.find(
      "event_listings",
      {
        tenant_id: req.params.tenant,
        event_id: req.params.event,
        published: true,
      },
      {},
      "event_id",
    );
    if (!listing) return res.sendStatus(404);
    const methods = await connections(req.params.tenant);
    res.json({ gateway: methods["Event tickets (Stripe)"] || demo });
  });
  r.get("/account", async (req, res) =>
    res.json({ account: (await account(req)) || null, demo }),
  );
  r.post("/presence", async (req, res) => {
    const identity = await readSession("portal", cookie(req), true);
    if (!identity)
      return res.status(401).json({ error: "Sign in to continue" });
    await query.change(
      "portal_accounts",
      { id: identity.user },
      { $set: { last_seen: new Date() } },
    );
    res.json({ ok: true });
  });
  r.post("/logout", async (req, res) => {
    await revokeSession("portal", cookie(req));
    res.clearCookie(cookieName, sessionOptions("portal"));
    res.json({ ok: true });
  });
  r.post("/auth", async (req, res) => {
    const a = z
      .object({
        mode: z.enum(["register", "login", "demo"]),
        role,
        name: z.string().trim().max(100).optional(),
        company: z.string().trim().max(160).optional(),
        email: z.string().trim().email().max(250).toLowerCase().optional(),
        password: z.string().max(128).optional(),
      })
      .parse(req.body);
    if (await limited("portal/" + ip(req), 35))
      return res.status(429).json({ error: "Try again in 15 minutes" });
    if (a.mode === "demo") {
      if (!demo) return res.status(403).json({ error: "Demo disabled" });
      const id = randomUUID();
      await query.insert("portal_accounts", {
        id: id,
        role: a.role,
        email: id + "@demo.invalid",
        name: a.role === "business" ? "Jordan Lee" : "Alex Park",
        company: a.role === "business" ? "Field Studio" : "",
        password: await hashPassword(randomUUID() + randomUUID()),
      });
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
      await query.insert("portal_accounts", {
        id: id,
        role: a.role,
        email: a.email.toLowerCase(),
        name: a.name,
        company: a.company || "",
        password: await hashPassword(a.password),
      });
      return signIn(res, id);
    }
    if (await limited("portal-account/" + a.role + "/" + a.email, 15))
      return res.status(429).json({ error: "Try again in 15 minutes" });
    const [row] = await query.find("portal_accounts", {
      role: a.role,
      email: a.email.toLowerCase(),
    });
    const valid = await checkPassword(
      a.password,
      row?.password || "unknown:" + "0".repeat(128),
    );
    if (!row || !valid)
      return res.status(401).json({ error: "Email or password is incorrect" });
    return signIn(res, row.id);
  });
  r.use(async (req, res, next) => {
    const a = await account(req);
    if (!a) return res.status(401).json({ error: "Sign in to book tickets" });
    res.locals.buyer = a;
    next();
  });
  r.post("/logout-others", async (req, res) => {
    const user = res.locals.buyer.id;
    if (req.body?.account !== user)
      return res.status(401).json({ error: "Your account changed. Sign in again." });
    const result = await sessions().deleteMany({
      kind: "portal", user, _id: { $ne: digest(cookie(req)) },
    });
    res.json({ count: result.deletedCount });
  });
  r.get("/bookings", async (req, res) => {
    if (
      req.query.account !== undefined &&
      req.query.account !== res.locals.buyer.id
    )
      return res
        .status(401)
        .json({ error: "Your account changed. Sign in again." });
    const buyer = res.locals.buyer,
      rows = await query.bookings(buyer.id, false);
    const received = await query.bookings(buyer.id, true);
    const booked = rows.map((b) => ({
      ...b,
      state:
        (b.provider === "demo" || (b.provider === "upi" && !b.upi_ref)) &&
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
          code: p.code,
          admit: p.admit,
          holder: p.holder,
        }));
      booked.push({
        ...b,
        quantity: passes.length,
        passes,
        upi_ref: undefined,
        upi_uri: undefined,
        review_note: undefined,
        unit_price: 0,
        checkout_url: null,
        receipt: null,
        received: true,
      });
    }
    res.json(booked);
  });
  r.post("/deliver", buyerDelivery);
  r.post("/share", async (req, res) => {
    const a = res.locals.buyer;
    if (a.role !== "business") throw Error("Business account required");
    const v = z
        .object({ id: z.string().uuid(), ticket: z.string().uuid() })
        .parse(req.body),
      [booking] = await query.find("bookings", {
        id: v.id,
        account_id: a.id,
        state: "paid",
      });
    if (!booking) throw Error("Booking unavailable");
    const token = randomBytes(32).toString("base64url");
    await transaction(booking.tenant_id, async (q) => {
      const [b] = await q.find("bookings", { id: v.id }),
        p = b.passes.find((p: any) => p.id === v.ticket);
      if (!p || p.voided || p.claimedBy)
        throw Error("Pass is unavailable for transfer");
      const [t] = await q.find("tickets", { id: p.id });
      if (t.used_at) throw Error("Pass is already used");
      await q.change(
        "pass_claims",
        { tenant_id: booking.tenant_id, ticket_id: p.id },
        { $set: { booking_id: v.id, digest: digest(token) } },
        true,
      );
    });
    res.json({ path: "/claim/" + token });
  });
  r.post("/claim-form", async (req, res) => {
    if (res.locals.buyer.role !== "attendee")
      throw Error("Sign in with an attendee account");
    const hash = digest(z.string().min(32).max(100).parse(req.body.token));
    const [claim] = await query.find("pass_claims", { digest: hash });
    if (
      !claim ||
      (claim.claimed_by && claim.claimed_by !== res.locals.buyer.id)
    )
      throw Error("Invitation unavailable");
    const [ticket] = await transaction(claim.tenant_id, (q) =>
      q.ticket({ id: claim.ticket_id }),
    );
    if (!ticket) throw Error("Ticket unavailable");
    res.json({ questions: ticket.questions || [] });
  });
  r.post("/claim", async (req, res) => {
    const buyer = res.locals.buyer;
    if (buyer.role !== "attendee")
      throw Error("Sign in with an attendee account");
    const token = z.string().min(32).max(100).parse(req.body.token),
      hash = digest(token),
      [v] = await query.find("pass_claims", { digest: hash });
    if (!v) throw Error("This invitation is unavailable");
    await transaction(v.tenant_id, async (q) => {
      const [b] = await q.find("bookings", { id: v.booking_id }),
        [claim] = await q.find("pass_claims", { digest: hash });
      if (!claim) throw Error("Invitation was replaced");
      if (claim.claimed_by === buyer.id) return;
      if (claim.claimed_by) throw Error("Invitation was already claimed");
      const [ticket] = await q.ticket({ id: v.ticket_id });
      if (!ticket || ticket.used_at || +new Date(ticket.ends_at) <= Date.now())
        throw Error("This pass can no longer be transferred");
      const pass = b.passes.find((p: any) => p.id === v.ticket_id);
      pass.token = seal({
        t: v.tenant_id,
        id: pass.id,
        p: "entry",
        exp: +new Date(ticket.ends_at),
      });
      pass.code = newCode();
      pass.claimedBy = buyer.id;
      pass.holder = buyer.name;
      await q.change(
        "tickets",
        { id: pass.id },
        {
          $set: {
            digest: digest(pass.token),
            ...codeFields(pass.code),
            recipient: buyer.email,
            holder: buyer.name,
            answers: validateAnswers(ticket.questions, req.body.answers),
          },
        },
      );
      await stageTicket(
        q,
        v.tenant_id,
        pass.id,
        "Email",
        buyer.email,
        "waiting",
      );
      await q.change("bookings", { id: b.id }, { $set: { passes: b.passes } });
      await q.change(
        "pass_claims",
        { digest: hash },
        { $set: { claimed_by: buyer.id } },
      );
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
          account: z.string().max(100).optional(),
          method: z.enum(["upi", "gateway"]).default("gateway"),
          quotedPrice: z.number().int().nonnegative().optional(),
          quotedGroup:z.number().int().positive().optional(),
          quotedCurrency:z.string().length(3).optional(),
          answers: z.array(z.array(z.string()).max(15)).max(20).optional(),
          names: z.array(z.string().trim().min(1).max(100)).max(20).optional(),
        })
        .parse(req.body);
    if (v.account !== undefined && v.account !== a.id)
      return res
        .status(401)
        .json({ error: "Your account changed. Sign in again." });
    if (await limited("reserve/" + a.id, 60))
      throw Error("Please wait before reserving more passes");
    const names = v.names || (v.quantity === 1 ? [a.name] : []);
    if (names.length !== v.quantity)
      throw Error("Enter a name for every ticket");
    const [tenant] = await query.find("tenants", { id: v.tenant });
    if (
      !tenant?.features.events ||
      tenant.status !== "active" ||
      (tenant.expires && tenant.expires <= new Date()) ||
      (await query.find("plans", { name: tenant.plan }))[0]?.features.events ===
        false
    )
      throw Error("Ticketing is unavailable");
    if (tenant.parent_id) {
      const [parent] = await query.find("tenants", {
        id: tenant.parent_id,
        status: "active",
      });
      if (
        !parent?.features.events ||
        (parent.expires && parent.expires <= new Date()) ||
        (await query.find("plans", { name: parent.plan }))[0]?.features
          .events === false
      )
        throw Error("Ticketing is unavailable");
    }
    const b = await transaction(v.tenant, async (q) => {
      const [event] = await q.lockEvent(v.event, true);
      if (!event || !event.published || +new Date(event.ends_at) <= Date.now())
        throw Error("Event is unavailable");
      const tier = event.tiers?.find((x: any) => x.name === v.tier);
      if (!tier) throw Error("Unknown pass type");
      if (v.answers && v.answers.length !== v.quantity)
        throw Error("Complete a form for each ticket");
      const answers = names.map((_, i) =>
        validateAnswers(event.questions, v.answers?.[i]),
      );
      const [previous] = await q.find("bookings", { id: v.id });
      const old =
        previous ||
        (
          await q.find("bookings", {
            account_id: a.id,
            event_id: v.event,
            tier: v.tier,
            quantity: v.quantity,
            state: "reserved",
            $or: [
              { provider: "stripe" },
              { provider: "upi", expires_at: { $gt: new Date() } },
              { provider: "upi", upi_ref: { $type: "string" } },
            ],
          })
        ).find((r) => JSON.stringify(r.buyer.names) === JSON.stringify(names));
      if (old) {
        if (
          old.account_id !== a.id ||
          (old.provider === "upi") !==
            (v.method === "upi" && old.unit_price > 0) ||
          old.tier !== tier.name ||
          old.event_id !== v.event ||
          old.quantity !== v.quantity ||
          JSON.stringify(old.answers ?? names.map(() => [])) !==
            JSON.stringify(answers) ||
          JSON.stringify(old.buyer.names || [old.buyer.name]) !==
            JSON.stringify(names)
        )
          throw Error("Booking reference is in use");
        return old;
      }
      // Existing holds retain their original checkout, price and expiry.
      const phase=salesPhase(event.sales);
      if(phase!=="open") throw Error(phase==="scheduled"?"Ticket sales have not opened.":"Ticket sales have closed.");
      if(v.quantity>(event.sales?.limit ?? 20)) throw Error("Too many passes for one booking.");
      if((v.quotedGroup!=null&&v.quotedGroup!==tier.group)||
        (v.quotedCurrency!=null&&v.quotedCurrency!==(tenant.brand.currency||"INR")))
        throw Error("Pass details changed. Refresh before paying.");
      if (v.quotedPrice != null && v.quotedPrice !== tier.price)
        throw Error("Pass price changed. Refresh before paying.");
      const [used] = await q.capacity(v.event, tier.name, false),
        [held] = await q.capacity(v.event, tier.name, true);
      if (used.n + held.n + v.quantity * tier.group > tier.capacity)
        throw Error("Not enough places remain for this booking");
      const cfg = await configFor(v.tenant),
        provider =
          tier.price === 0
            ? "free"
            : v.method === "upi"
              ? tenant.event_upi?.enabled &&
                tenant.event_upi.vpa &&
                (tenant.brand.currency || "INR") === "INR"
                ? "upi"
                : null
              : cfg.STRIPE_KEY &&
                  (cfg.STRIPE_BOOKING_SECRET || cfg.STRIPE_WEBHOOK_SECRET)
                ? "stripe"
                : demo
                  ? "demo"
                  : null;
      if (!provider)
        throw Error("The organizer has not connected event payments");
      const [row] = await q.insert("bookings", {
        tenant_id: v.tenant,
        id: v.id,
        account_id: a.id,
        event_id: v.event,
        tier: v.tier,
        quantity: v.quantity,
        admit: tier.group,
        unit_price: tier.price,
        currency: tenant.brand.currency || "INR",
        state: "reserved",
        provider: provider,
        ...(provider === "upi"
          ? {
              upi_payee: tenant.event_upi.vpa,
              upi_uri:
                upiUri(
                  { name: tenant.name, brand: { upi: tenant.event_upi.vpa } },
                  tier.price * v.quantity,
                ) +
                "&tr=" +
                v.id.replaceAll("-", "") +
                "&tn=" +
                encodeURIComponent("Booking " + v.id),
            }
          : {}),
        expires_at: new Date(Date.now() + 45 * 60000),
        buyer: { ...a, names },
        answers,
        seller: { name: tenant.name, brand: tenant.brand },
      });
      if (provider === "free") {
        await settleBooking(q, v.tenant, row.id, "free");
        row.state = "paid";
      }
      return row;
    });
    notifyProgramme();
    if (["expired", "rejected"].includes(b.state))
      return res
        .status(410)
        .json({ error: "Hold closed. Start a new booking." });
    if (b.provider === "upi")
      return res.json({ id: b.id, state: b.state, provider: b.provider });
    if (b.state === "paid" || b.provider === "demo" || b.checkout_url)
      return res.json({
        id: b.id,
        provider: b.provider,
        state: b.state,
        url:
          b.state === "reserved" && +new Date(b.expires_at) > Date.now()
            ? b.checkout_url
            : undefined,
      });
    const result = await openStripe(b);
    res.json({
      id: b.id,
      provider: b.provider,
      state: b.state,
      url: result.url,
    });
  });
  r.post("/reconcile", async (req, res) => {
    const buyer = res.locals.buyer;
    if (await limited("booking-recovery/" + buyer.id, 30))
      throw Error("Please wait before checking again");
    const [b] = await query.find("bookings", {
      id: z.string().uuid().parse(req.body.id),
      account_id: buyer.id,
      provider: "stripe",
    });
    if (!b) throw Error("Booking unavailable");
    if (b.state === "reserved") await reconcileBooking(b);
    res.json({ ok: true });
  });
  r.post("/upi-reference", async (req, res) => {
    const { id, reference } = z
      .object({
        id: z.string().uuid(),
        reference: z
          .string()
          .trim()
          .regex(/^\d{12}$/, "Enter the 12-digit bank reference"),
      })
      .parse(req.body);
    const buyer = res.locals.buyer;
    if (await limited("upi/" + buyer.id, 30)) throw Error("Try again later");
    const [b] = await query.find("bookings", {
      id,
      account_id: buyer.id,
      provider: "upi",
    });
    if (!b) throw Error("Booking unavailable");
    await transaction(b.tenant_id, async (q) => {
      if (b.upi_ref === reference) return;
      const rows = await q.change(
        "bookings",
        {
          id,
          state: "reserved",
          expires_at: { $gt: new Date() },
          upi_ref: null,
        },
        { $set: { upi_ref: reference, submitted_at: new Date() } },
      );
      if (!rows.length)
        throw Error(
          "Hold closed or already submitted. Contact the organizer if debited.",
        );
      await audit(q, b.tenant_id, buyer.id, "upi.submitted", id);
    });
    notifyProgramme();
    void notify(b.tenant_id);
    res.json({ ok: true });
  });
  r.post("/demo-payment", async (req, res) => {
    if (!demo) return res.status(403).json({ error: "Demo disabled" });
    const [b] = await query.find("bookings", {
      id: z.string().uuid().parse(req.body.id),
      account_id: res.locals.buyer.id,
      provider: "demo",
    });
    if (!b) throw Error("Booking unavailable");
    await transaction(b.tenant_id, (q) =>
      settleBooking(q, b.tenant_id, b.id, "demo"),
    );
    notifyProgramme();
    void notify(b.tenant_id);
    res.json({ ok: true });
  });
  return r;
}

async function openStripe(b: any) {
  if (b.provider !== "stripe") throw Error("Invalid payment method");
  // A lost response is not a declined payment. Never recreate a session
  // once Stripe could have discarded the original idempotency key.
  if (!b.created_at || Date.now() - +new Date(b.created_at) >= day)
    throw Error(
      "The organizer must verify the original checkout. Do not pay again.",
    );
  const key = (await configFor(b.tenant_id)).STRIPE_KEY;
  if (!key)
    throw Error(
      "Payment setup unavailable. Check your ticket wallet before retrying.",
    );
  const a = b.buyer;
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
  const response = await fetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + key,
      "Idempotency-Key": b.id,
    },
    body: form,
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) {
    const failure = (await response.json().catch(() => null)) as {
      error?: { type?: string };
    } | null;
    // Only an explicit validation rejection rules out a new checkout.
    // A timeout, idempotency conflict or unknown response keeps the hold.
    if (
      response.status === 400 &&
      failure?.error?.type === "invalid_request_error"
    ) {
      await transaction(b.tenant_id, async (q) => {
        const changed = await q.change(
          "bookings",
          { id: b.id, state: "reserved", checkout_id: null },
          { $set: { state: "expired", checked_at: new Date() } },
        );
        if (changed.length)
          await audit(
            q,
            b.tenant_id,
            "Stripe",
            "booking.checkout_rejected",
            b.id,
          );
      });
      notifyProgramme();
      throw Error(
        "Checkout was rejected. Check the booking in your ticket wallet.",
      );
    }
    throw Error(
      "Checkout could not be verified. Check your ticket wallet before retrying.",
    );
  }
  const result: any = await response.json();
  if (
    !/^cs_[\w-]+$/.test(result.id) ||
    result.client_reference_id !== b.id ||
    result.amount_total !== b.quantity * b.unit_price ||
    result.currency !== b.currency.toLowerCase() ||
    (result.status != null && result.status !== "open") ||
    typeof result.url !== "string" ||
    !/^https:\/\//.test(result.url)
  )
    throw Error("Unexpected Stripe checkout response");
  const saved = await transaction(b.tenant_id, (q) =>
    q.change(
      "bookings",
      {
        id: b.id,
        state: "reserved",
        $or: [{ checkout_id: null }, { checkout_id: result.id }],
      },
      { $set: { checkout_id: result.id, checkout_url: result.url } },
    ),
  );

  if (!saved.length)
    throw Error("Checkout changed. Check your ticket wallet before paying.");
  return result;
}
async function applyStripe(b: any, session: any, expired: boolean) {
  if (
    !session?.id ||
    typeof session.id !== "string" ||
    session.client_reference_id !== b.id ||
    (b.checkout_id && session.id !== b.checkout_id) ||
    (!expired &&
      (session.payment_status !== "paid" ||
        session.amount_total !== b.quantity * b.unit_price ||
        session.currency !== b.currency.toLowerCase()))
  )
    return false;
  return transaction(b.tenant_id, async (q) => {
    const [current] = await q.find("bookings", {
      id: b.id,
      provider: "stripe",
    });
    if (!current || (current.checkout_id && session.id !== current.checkout_id))
      return false;
    if (current.state !== "reserved")
      return current.state === (expired ? "expired" : "paid");
    await q.change(
      "bookings",
      { id: b.id },
      {
        $set: {
          checkout_id: session.id,
          checked_at: new Date(),
          ...(expired ? { state: "expired" } : {}),
        },
      },
    );
    if (expired) await audit(q, b.tenant_id, "Stripe", "booking.expired", b.id);
    else await settleBooking(q, b.tenant_id, b.id, "stripe");
    return true;
  });
}
export async function reconcileBooking(b: any, checkout?: string) {
  if (checkout && b.checkout_id && b.checkout_id !== checkout)
    throw Error("A different checkout is already linked to this booking");
  const expected = b.checkout_id || checkout;
  if (!expected) {
    // Recreate the same request only. Stripe deduplicates by booking id.
    await openStripe(b);
    return;
  }
  const key = (await configFor(b.tenant_id)).STRIPE_KEY;
  if (!key) throw Error("Stripe is unavailable");
  const response = await fetch(
    "https://api.stripe.com/v1/checkout/sessions/" +
      encodeURIComponent(expected),
    {
      headers: { Authorization: "Bearer " + key },
      signal: AbortSignal.timeout(9000),
    },
  );
  if (!response.ok) throw Error("Unable to verify checkout. Do not pay again.");
  const session: any = await response.json();
  if (session?.id !== expected || session.client_reference_id !== b.id ||
      (checkout && (session.amount_total !== b.quantity * b.unit_price ||
        session.currency !== b.currency.toLowerCase())))
    throw Error("Checkout does not match the original booking");
  if (session.status === "open") {
    if (checkout && !b.checkout_id) {
      if (typeof session.url !== "string" || !session.url.startsWith("https://checkout.stripe.com/"))
        throw Error("Cannot verify checkout link");
      await transaction(b.tenant_id, async q => {
        const stored = await q.change("bookings",
          { id: b.id, state: "reserved", provider: "stripe", checkout_id: null },
          { $set: { checkout_id: expected, checkout_url: session.url, checked_at: new Date() } });
        if (!stored.length) throw Error("Booking changed. Refresh payments.");
      });
    }
    return;
  }
  if (
    !["complete", "expired"].includes(session.status) ||
    !(await applyStripe(
      b,
      session,
      session.status === "expired" && session.payment_status !== "paid",
    ))
  )
    throw Error("Payment has not been verified");
  notifyProgramme();
  void notify(b.tenant_id);
}
export async function bookingMaintenance() {
  const rows = await query.find(
    "bookings",
    {
      state: "reserved",
      provider: "stripe",
      $and: [
        {
          $or: [
            { checkout_id: { $type: "string" } },
            { created_at: { $gt: new Date(Date.now() - day) } },
          ],
        },
      ],
      $or: [
        { checked_at: null },
        { checked_at: { $lt: new Date(Date.now() - 60000) } },
      ],
    },
    { checked_at: 1 },
    "",
    12,
  );
  for (const b of rows) {
    const claimed = await query.change(
      "bookings",
      { id: b.id, state: "reserved", checked_at: b.checked_at ?? null },
      { $set: { checked_at: new Date() } },
    );
    if (claimed.length)
      try {
        await reconcileBooking(claimed[0]);
      } catch {
        console.warn("Stripe booking verification pending", b.id);
      }
  }
}
