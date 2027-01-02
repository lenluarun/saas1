import { publicRates, saveQuote } from "./featurePricing";
import { shareOf } from "../shared/returns";
import { checkTaxId } from "../shared/gst";
import { delivery, whatsappWebhook } from "./delivery";
import { workspace, mcp } from "./workspace";
import { labels } from "../shared/invoice";
import { dispatch } from "./dispatch";
import { numberOf, entryPass, scanTicket } from "./tickets";
import { ticketNumber } from "../shared/tickets";
import { printerJob } from "../shared/printer";
import { receiptPdf, ticketPdf } from "./pdf";
import { mobile } from "../shared/model";
import { enrollment, team } from "./enrollment";
import { phone, register } from "./pair";
import {
  databaseFailure,
  hasActivePlatformOwner,
  hasVerifiedDatabase,
} from "./installation";
import { agreements } from "./agreements";
import { homepage, media } from "./homepage";
import { owner, plans } from "./owner";
import { native, billingOwner, requestPlan } from "./native";
import { nativeControl, nativeBusiness, pairSheet, isSheetFailure, nativeStaffAvailable, nativeDirectoryBlocked } from "./nativeSheets";
import { sessions, readDevice, renewDevice } from "./sessions";
import { cloudReadable, edition } from "./nativeEdition";
import { security, resets, verifyFactor, limited, ip } from "./security";

import express, {
  type Request,
  type Response,
  type NextFunction,
} from "express";
import helmet from "helmet";
import { MongoError } from "mongodb";
import {
  checkSessions,
  createSession,
  onlineUsers,
  readSession,
  revokeSession,
  sessionLifetime,
  cookieToken,
  sessionOptions,
} from "./sessions";
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";

import { z, ZodError } from "zod";
import bwipjs from "bwip-js/node";
import { nativeResets, privateAccess } from "./nativeReset";
import { connection, database, query, transaction, audit } from "./db";
import { seed, createTenant, demo, needsSetup } from "./seed";
import { hashPassword, checkPassword, digest, open, seal } from "./crypto";
import { perform, snapshot, salesChannels, allow, base } from "./operations";

import type { Tenant, User } from "../shared/model";
import { notify, stream, notifyProgramme } from "./live";
import { orderPayment, gatewayWebhook } from "./gateways";
import { bookingRoutes, bookingWebhook, seedProgramme } from "./bookings";
import { studioRoutes } from "./studio";
import { digitalRoutes, digitalPdf } from "./digital";
if (process.env.NODE_ENV === "test") {
  await seed();
  await seedProgramme();
}

export const app = express();
const production =
  process.env.NODE_ENV === "production" ||
  process.argv.includes("--production");
app.disable("x-powered-by");
app.use(
  helmet({
    contentSecurityPolicy: production
      ? {
          directives: {
            "img-src": ["'self'", "data:", "blob:", "https:"],
            "script-src": ["'self'"],
            "connect-src": ["'self'"],
            "upgrade-insecure-requests": null,
          },
        }
      : false,
    strictTransportSecurity:
      process.env.NODE_ENV === "production" ? undefined : false,
  }),
);
app.get("/webhooks/whatsapp/:tenant", whatsappWebhook);
app.post(
  "/webhooks/whatsapp/:tenant",
  express.raw({ type: "application/json", limit: "256kb" }),
  whatsappWebhook,
);
// Database connectivity and account readiness are separate signals. Keep
// /ready as the release gate, even when the public catalogue is available.
app.get("/health/database", health("database"));
app.get("/health/public", health("public"));
app.get("/health/ready", health("ready"));

// Bind the check to the matched route. Express also accepts a trailing slash.
function health(scope: "database" | "public" | "ready") {
  return async (_req: Request, res: Response) => {
    res.set("Cache-Control", "no-store");
    try {
      await database().client.connect();
      await Promise.all([query.ping(), checkSessions()]);
      if (process.env.NODE_ENV === "production" && scope !== "database") {
        if (!(await hasVerifiedDatabase(database()))) {
          console.error("Readiness failed", "unverified_database");
          return res.set("Retry-After", "15").sendStatus(503);
        }
        if (scope === "ready" && !(await hasActivePlatformOwner(database()))) {
          console.error("Readiness failed", "platform_owner_unavailable");
          return res.set("Retry-After", "15").sendStatus(503);
        }
      }
      if (scope !== "database") {
        // No public event is a valid state. Verify read access without returning data.
        const projection = { _id: 1 };
        await Promise.all(
          ["plans", "event_listings"].map((name) =>
            database().collection(name).findOne({}, { projection }),
          ),
        );
      }
      res.sendStatus(200);
    } catch (error) {
      console.error("Readiness failed", databaseFailure(error));
      res.set("Retry-After", "2").sendStatus(503);
    }
  };
}
app.post(
  "/webhooks/bookings/stripe",
  express.raw({ type: "application/json", limit: "256kb" }),
  bookingWebhook,
);
app.post(
  "/webhooks/:provider",
  express.raw({ type: "application/json", limit: "256kb" }),
  gatewayWebhook,
);
const parseBody = express.json({ limit: "2mb" });
app.use((req, res, next) =>
  req.path === "/api/owner/promotions" ? next() : parseBody(req, res, next),
);
let calls = 0;
app.use("/api", (req, res, next) => {
  calls++;
  res.set("Cache-Control", "no-store");
  if (
    !["GET", "HEAD"].includes(req.method) &&
    (req.get("sec-fetch-site") === "cross-site" ||
      (req.get("origin") &&
        process.env.NODE_ENV === "production" &&
        req.get("origin") !== process.env.PUBLIC_BASE_URL?.replace(/\/$/, "")))
  )
    return res.status(403).json({ error: "Cross-site request rejected" });
  if (req.method === "POST" && !req.is("application/json"))
    return res.status(415).json({ error: "JSON required" });
  next();
});
app.get("/api/public/homepage", async (_req, res) =>
  res.json(await homepage()),
);
app.use("/api/public/promotions", media);
app.get("/api/public/feature-pricing", publicRates);
app.get("/api/public/plans", async (_req, res) => {
  const configured = await query.find(
    "plans",
    { name: { $in: [...plans] } },
    {},
    "name monthly annual trialDays features limits",
  );
  res.json(
    plans.map((name) => configured.find((p) => p.name === name) ?? { name }),
  );
});
app.post("/api/workspace/mcp", mcp);
app.use("/api/public/bill", digitalRoutes());
app.use("/api/portal", bookingRoutes());
type Context = { user: User; tenant: Tenant };
const ctx = (r: Response) => r.locals as Context;
const tokenOf = (req: Request) => cookieToken(req.get("cookie"), "tm_session");
async function session(res: Response, row: any, ttl = sessionLifetime, licenseEnd?: Date) {
  const mode = edition(res.req);
  const resume = mode && res.req.body?.remember === true ? randomBytes(32).toString("hex") : undefined;
  if (mode) ttl = sessionLifetime;
  const token = await createSession(
    {
      kind: "staff",
      tenant: row.tenant_id,
      user: row.id,
    },
    ttl, mode ? {edition:mode,resume,licenseEnd} : undefined,
  );
  // Diagnostic label only. Never use a client-provided platform for authorization.
  const windows = /^LenluBM\/(\d{1,5}\.\d{1,5}\.\d{1,5}) \(Windows\)$/.exec(res.req.get("User-Agent") || "");
  const app = mode && windows ? { platform:"Windows", edition:mode, version:windows[1] } : null;
  await query.change(
    "staff",
    { tenant_id: row.tenant_id, id: row.id },
    { $set: { last_login: new Date(), last_seen: new Date(),
      ...(connection().control ? {last_login_app:app} : {}) } },
  );
  await revokeSession("staff", tokenOf(res.req));
  res.cookie("tm_session", token, { ...sessionOptions("staff"), maxAge: ttl });
  res.json(resume ? {ok:true,resume} : {ok:true});
}
async function staffAvailable() {
  return (
    process.env.NODE_ENV !== "production" ||
    !!(await database()
      .collection("staff")
      .findOne({}, { projection: { _id: 1 } }))
  );
}
app.get("/api/mode", async (req, res) => {
  if (!(await staffAvailable()))
    return res
      .set("Retry-After", "15")
      .json({ demo: false, setup: false, brand: null, available: false });
  const host = req.hostname.toLowerCase();
  const [t] = await query.find(
    "tenants",
    { $or: [{ "brand.domain": host }, { slug: host.split(".")[0] }] },
    {},
    "name brand",
    1,
  );
  res.json({
    demo,
    brand: t
      ? {
          name: t.name,
          brand: {
            primary: t.brand.primary,
            secondary: t.brand.secondary,
            logo: t.brand.logo,
          },
        }
      : null,
    setup: await needsSetup(),
  });
});
app.post("/api/setup", async (req, res) => {
  if (process.env.NODE_ENV === "production") return res.sendStatus(404);
  const input = z
    .object({
      code: z.string().trim().max(256),
      name: z.string().trim().min(1).max(80),
      owner: z.string().trim().min(1).max(80),
      email: z.string().trim().email().max(250),
      password: z.string().min(12).max(128),
    })
    .parse(req.body);
  const secret = process.env.SETUP_TOKEN;
  if (
    !secret ||
    !timingSafeEqual(
      Buffer.from(digest(secret)),
      Buffer.from(digest(input.code)),
    )
  )
    return res.status(403).json({ error: "Check your private setup code." });
  await transaction(null, async (q) => {
    if (!(await needsSetup(q)))
      throw Error("Setup is complete. Sign in to continue.");
    // The fixed primary key also serializes concurrent first-owner attempts.
    await createTenant(
      q,
      "maple",
      input.name,
      "workspace",
      input.owner,
      input.email,
      input.password,
      true,
    );
    await audit(q, "maple", "owner", "workspace.created", "maple");
  });
  await session(res, { id: "owner", tenant_id: "maple" });
});
app.post("/api/demo", async (req, res) => {
  if (!demo) return res.status(403).json({ error: "Demo disabled" });
  const role = z
    .enum(["owner", "manager", "cashier", "gate", "packer", "floor"])
    .parse(req.body.role || "owner");
  const id = role === "owner" ? "owner" : "demo-" + role;
  if (role !== "owner")
    await query.insertOnce(
      "staff",
      { tenant_id: "maple", id },
      {
        email: id + "@demo.invalid",
        password: await hashPassword(randomUUID()),
        name: "Demo " + role,
        role,
        department: "all",
        agency: false,
      },
    );
  await session(res, { id, tenant_id: "maple" });
});
app.post("/api/contact", async (req, res) => {
  if (await limited("contact/" + ip(req), 5))
    return res.status(429).json({ error: "Please try later" });
  if (req.body?.type === "quote") return saveQuote(req,res);
  const data = z
    .object({
      email: z.string().email().max(250),
      message: z.string().trim().min(10).max(1200),
    })
    .parse(req.body);
  await query.insert("notifications", { ...data, created_at: new Date() });
  res.json({ ok: true });
});
app.use("/api", nativeControl);
app.get("/api/native/ready", privateAccess, async (req,res)=>{
  res.set("Cache-Control","no-store");
  if (edition(req)==="cloud" && !(await cloudReadable()))
    return res.set("Retry-After","15").status(503).json({
      code:"BM_CLOUD_UNAVAILABLE",error:"Cloud storage is unavailable. Keep local changes and retry.",
    });
  res.json({storage:edition(req) ?? "sheets",schema:1});
});
app.use("/api/native/auth", nativeResets);
// Existing app builds use the original paths. Native requests must never reach website SMTP.
app.use("/api/auth", (req,res,next) =>
  req.get("X-BM-Client") === "native" ? nativeResets(req,res,next) : resets(req,res,next));
app.use("/api", enrollment(session), phone);
app.post("/api/login", async (req, res) => {
  // No credential can work in an empty directory. Don't record a bad
  // password or consume login attempts while operators restore access.
  if (connection().control) {
    if (!await nativeStaffAvailable()) return nativeDirectoryBlocked(res);
  } else if (!(await staffAvailable())) {
    return res.set("Retry-After", "15").status(503).json({
      error: "Sign-in is temporarily unavailable. Please try again shortly.",
    });
  }
  const input = z
    .object({
      email: z.string().trim().max(250).toLowerCase(),
      password: z.string().max(128),
      code: z.string().trim().max(32).default(""),
      remember: z.union([z.boolean(), z.literal("on")]).optional(),
    })
    .parse(req.body);
  const address = ip(req);
  if (
    (await limited("staff/" + address, 35)) ||
    (await limited("login/" + input.email, 15))
  )
    return res
      .status(429)
      .json({ error: "Too many attempts. Try again in 15 minutes." });
  const filter = input.email.includes("@")
    ? { email: input.email }
    : { username: input.email, agency: true };
  // Keep the normal indexed lookup. Legacy imports and privately provisioned
  // owner usernames can retain case. Never guess between ambiguous matches.
  let [u] = await query.find("staff", filter, {}, "", 1);
  if (!u) {
    const matches = await database()
      .collection("staff")
      .find(filter, {
        collation: { locale: "en", strength: 2 },
        limit: 2,
      })
      .toArray();
    if (matches.length === 1) u = matches[0];
  }
  const valid = await checkPassword(
    input.password,
    u?.password || "unknown:" + "0".repeat(128),
  );
  if (valid && !u?.disabled && u?.factor && !input.code)
    return res
      .status(401)
      .json({ error: "Enter your authenticator or recovery code" });
  const ok = !!u && !u.disabled && valid && (await verifyFactor(u, input.code));
  const email = u?.email || input.email,
    agent = (req.get("user-agent") || "").slice(0, 150);
  const [prior] = await query.find(
    "login_history",
    { email, success: true },
    { created_at: -1 },
    "agent address",
    1,
  );
  await query.insert("login_history", {
    email,
    agent,
    success: ok,
    created_at: new Date(),
    address: digest(address),
    unusual:
      !!prior && (prior.agent !== agent || prior.address !== digest(address)),
  });
  if (!ok) return res.status(401).json({ error: "Check your credentials" });
  const [tenant] = await query.find("tenants", { id: u.tenant_id });
  if (req.get("X-BM-Client") === "native") {
    if (u.agency) return res.status(403).json({error:"Use your business workspace account"});
    if (tenant?.status === "suspended")
      return res.status(403).json({error:"This business is suspended. Contact your workspace owner or Lenlu support."});
    if (tenant?.status === "active" && tenant.expires && tenant.expires <= new Date() && billingOwner(u)) {
      // Expired accounts can request renewal after password and MFA verification.
      // Never create a session or grant business data access on this path.
      if (req.body.renew === true)
        return res.json({...await requestPlan(tenant,u,"Renew expired license"),renewal:true});
      return res.status(403).json({error:"License expired",renewable:true});
    }
  }
  if (
    !tenant ||
    tenant.status !== "active" ||
    (tenant.expires && tenant.expires <= new Date())
  )
    return res.status(403).json({ error: "Business access is inactive" });
  await session(res, u, input.remember ? 30 * 86400000 : sessionLifetime, tenant.expires);
});
app.post("/api/logout", async (req, res) => {
  await revokeSession("staff", tokenOf(req));
  res.clearCookie("tm_session", sessionOptions("staff"));
  res.json({ ok: true });
});
app.get("/api/public/ticket/:token/pdf", async (req, res) => {
  const token = req.params.token,
    { t } = open(token, "entry");
  const pass = await transaction(t, (q) => entryPass(q, t, token));
  if (!pass || pass.used_at) throw Error("Ticket unavailable");

  res
    .attachment("Ticket.pdf")
    .send(await ticketPdf(pass, pass.encodedCode ? numberOf(pass) : token));
});
app.post("/api/public/pass", async (req, res) => {
  const token = z.string().max(3000).parse(req.body.token);
  const { t } = open(token, "entry");
  const pass = await transaction(t, (q) => entryPass(q, t, token));
  if (!pass) throw Error("Pass unavailable");
  res.set("Cache-Control", "no-store").json({
    number: numberOf(pass),
    code: pass.encodedCode ? numberOf(pass) : token,
    name: pass.name,
    venue: pass.venue,
    tier: pass.tier,
    admit: pass.admit,
    starts_at: pass.starts_at,
    used: !!pass.used_at,
  });
});
app.get("/api/public/receipt/:token{/pdf}", async (req, res) => {
  const v = open(req.params.token, "receipt");
  const [t] = await query.find("tenants", { id: v.t }, {}, "name brand");
  const [sale] = await transaction(v.t, (q) =>
    q.sales({
      id: v.id,
      created_at: { $gt: new Date(Date.now() - 60 * 86400000) },
    }),
  );
  if (!sale) throw Error("Receipt unavailable");
  const seller = sale.seller || t;
  if (req.query.format === "escpos" && !req.path.endsWith("/pdf")) {
    const width = z.enum(["58mm", "80mm"]).parse(req.query.width);
    const job = printerJob(sale, seller, base() + "/r/" + req.params.token, width);
    return res.attachment(sale.reference + ".bin").send(Buffer.from(job));
  }
  if (req.path.endsWith("/pdf")) {
    const bytes = await receiptPdf(
      sale,
      seller,
      base() + "/r/" + req.params.token,
      z.enum(["58mm", "80mm", "A4"]).default("A4").parse(req.query.width),
    );
    return res.attachment(sale.reference + ".pdf").send(bytes);
  }
  delete sale.cashier_id;
  delete seller.brand.couponCode;
  delete seller.brand.couponPercent;
  res.json({
    tenant: seller,
    sale: { ...sale, customer_id: undefined },
    template: seller.brand.template,
  });
});
app.post("/api/public/receipt/:token", async (req, res) => {
  const v = open(req.params.token, "receipt");
  await transaction(v.t, async (q) => {
    const [s] = await q.find("sales", {
      id: v.id,
      created_at: { $gt: new Date(Date.now() - 60 * 86400000) },
    });
    if (!s || s.status === "Refunded") throw Error("Receipt unavailable");
    if (req.body.action === "return") {
      const reason = z.string().trim().min(3).max(600).parse(req.body.reason);
      await q.insertOnce(
        "returns",
        { tenant_id: v.t, sale_id: v.id },
        { reason: reason, state: "Requested", created_at: new Date() },
      );
      await q.change(
        "sales",
        { id: v.id },
        { $set: { status: "Return requested" } },
      );
    } else if (req.body.action === "claim") {
      if (s.loyalty_claimed) throw Error("Points have already been claimed");
      const [c] = await q.find("customers", {
        archived_at: null,
        phone: {
          $in: [
            z.string().max(22).parse(req.body.phone),
            "+" + mobile(req.body.phone),
          ],
        },
      });
      if (!c) throw Error("Loyalty account not found");
      const earned = Math.floor(s.total / 100);
      const awarded = earned - shareOf(earned, s.refundTotal || 0, s.total);
      await q.change("customers", { id: c.id }, { $inc: { points: awarded } });
      await q.change(
        "sales",
        { id: v.id },
        { $set: { loyalty_claimed: true, customer_id: c.id, points: earned } },
      );
    } else throw Error("Unknown receipt action");
    await audit(q, v.t, "receipt holder", req.body.action, v.id);
  });
  res.json({ ok: true });
});
app.get("/api/public/order/:token", async (req, res) => {
  const v = open(req.params.token, "order");
  const [o] = await transaction(v.t, (q) =>
    q.find("orders", { id: v.id }, {}, "reference tracking status"),
  );
  if (!o) throw Error("Order unavailable");
  res.json(o);
});
app.use("/api", async (req, res, next) => {
  const mode = edition(req);
  const renewing = req.path === "/native/resume" && req.method === "POST";
  if (renewing && (!mode || await limited("resume/"+ip(req),60)))
    return res.status(403).json({error:"Device unavailable"});
  const identity = renewing && mode ? await readDevice(mode,req.body?.resume) : await readSession(
    "staff",
    tokenOf(req),
    req.method === "POST" && req.path === "/presence",
  );
  if (!identity || identity.edition !== mode)
    return res.status(401).json({ error: "Sign in to your workspace" });
  const [u] = await query.find(
    "staff",
    { tenant_id: identity.tenant, id: identity.user, disabled: {$ne:true} },
    {},
    "id tenant_id role name agency department platform_role event_id",
  );
  if (!u) return res.status(401).json({ error: "Sign in to your workspace" });
  res.locals.sid = identity._id;
  if (identity.support && u.agency) {
    if (req.path === "/support/exit" && req.method === "POST") {
      await audit(
        query,
        identity.support.id,
        u.tenant_id + "/" + u.id,
        "support.ended",
        identity.support.id,
      );
      await sessions().updateOne(
        { _id: identity._id },
        { $unset: { support: 1 } },
      );
      return res.json({ ok: true });
    }
    if (identity.support.until <= new Date()) {
      await sessions().updateOne(
        { _id: identity._id },
        { $unset: { support: 1 } },
      );
      return res.status(401).json({ error: "Support session ended" });
    }
    if (
      req.method !== "GET" ||
      ![
        "/data",
        "/studio/bills",
        "/studio/listings",
        "/studio/bookings",
        "/barcode",
        "/presence",
      ].includes(req.path)
    )
      return res.status(403).json({ error: "Read-only support session" });
    Object.assign(u, {
      agency: false,
      tenant_id: identity.support.id,
      id: "support",
      support: identity.support.until,
    });
  }
  const [t] = await query.find("tenants", { id: u.tenant_id });
  if (!t || t.status !== "active" || (t.expires && t.expires <= new Date()))
    return res.status(403).json({ error: "Business access is inactive" });
  res.locals.licenseEnd = t.expires;
  if (t.parent_id) {
    const [parent] = await query.find("tenants", {
      id: t.parent_id,
      status: "active",
    });
    if (!parent || (parent.expires && parent.expires <= new Date()))
      throw Error("Main business inactive");
    const [parentPlan] = await query.find("plans", { name: parent.plan });
    if (parent.expires && (!t.expires || parent.expires < t.expires))
      res.locals.licenseEnd = parent.expires;
    for (const key of ["retail", "events", "commerce"])
      t.features[key] =
        t.features[key] &&
        parent.features[key] &&
        parentPlan?.features?.[key] !== false;
  }
  const [plan] = await query.find("plans", { name: t.plan });
  res.locals.planLimits = plan?.limits;
  if (plan)
    for (const k of ["retail", "events", "commerce"])
      t.features[k] = t.features[k] && plan.features[k];
  if (u.department && u.department !== "all")
    t.features = {
      ...t.features,
      retail: t.features.retail && u.department === "grocery",
      events: t.features.events && u.department === "events",
      commerce: t.features.commerce && u.department === "business",
    };
  if (renewing && mode) {
    if (u.agency || u.support) return res.status(403).json({error:"Workspace unavailable"});
    const auth = await renewDevice(identity._id,mode,res.locals.licenseEnd);
    if (!auth) return res.status(401).json({error:"Sign in to your workspace"});
    res.set("Cache-Control","no-store");
    res.cookie("tm_session",auth.token,{...sessionOptions("staff"),maxAge:sessionLifetime});
    return res.json({ok:true,resume:auth.resume});
  }
  Object.assign(res.locals, { user: u, tenant: t });
  next();
});
app.post("/api/native/sheets", pairSheet);
app.use("/api", nativeBusiness);
app.get("/api/native/document/:kind/:token",async(req,res)=>{
  const {user,tenant}=ctx(res);
  if (!res.locals.sheetStore) throw Error("Private workspace required");
  const kind=z.enum(["receipt","bill"]).parse(req.params.kind);
  const claim=open(req.params.token,kind);
  if(claim.t!==tenant.id)throw Error("Document unavailable");
  if(kind==="bill"){
    allow(user,["owner","manager"]);
    const [bill]=await transaction(tenant.id,q=>q.find("bills",{id:claim.id,
      ...((user.department||"all")==="all"?{}:{department:user.department})}));
    if(!bill)throw Error("Document unavailable");
    return res.type("application/pdf").send(await digitalPdf(bill,tenant,true));
  }
  allow(user,["owner","manager","cashier"]);
  const [sale]=await transaction(tenant.id,q=>q.sales({id:claim.id,
    ...(user.role==="cashier"?{cashier_id:user.id}:{}),channel:{$in:salesChannels(tenant)}}));
  if(!sale)throw Error("Receipt unavailable");
  if(req.query.format==="escpos"){
    const job=printerJob(sale,sale.seller||tenant,req.params.token,z.enum(["58mm","80mm"]).parse(req.query.width));
    return res.type("application/octet-stream").send(Buffer.from(job));
  }
  res.type("application/pdf").send(await receiptPdf(sale,sale.seller||tenant,req.params.token,
    z.enum(["58mm","80mm","A4"]).parse(req.query.width),true));
});
app.use("/api/native", native);
app.use("/api/workspace", workspace);
app.use("/api/delivery", delivery);
app.use("/api/dispatch", dispatch);
app.use("/api/team", team);
app.use("/api/register", register);
app.use("/api/security", security);
app.use("/api/owner", owner);
app.use("/api/agreements", agreements());
app.post("/api/presence", async (_req, res) => {
  const { user } = ctx(res);
  await query.change(
    "staff",
    { tenant_id: user.tenant_id, id: user.id },
    { $set: { last_seen: new Date() } },
  );
  res.json({ ok: true });
});
app.get("/api/presence", async (_req, res) => {
  const { user, tenant } = ctx(res);
  allow(user, ["owner", "manager"]);
  const rows = await query.roster(
    user.tenant_id,
    user.department || "all",
    user.id,
    !!tenant.features.events,
  );
  const online = await onlineUsers(
    tenant.id,
    rows.map((row) => row.id),
  );
  for (const row of rows) row.online = online.has(row.id);
  res.json(rows.sort((a, b) => Number(b.online) - Number(a.online)));
});
app.use("/api/studio", studioRoutes());
app.get("/api/live", stream);
app.get("/api/data", async (req, res) => {
  const { user, tenant } = ctx(res);
  // The platform console loads its own reports. Keep the normal snapshot for
  // store users (including support sessions) who land on an owner URL.
  if (
    req.query.view === "owner" &&
    user.agency &&
    user.role === "owner" &&
    res.locals.user.platform_role === "SUPER_ADMIN"
  )
    return res.json({ ownerOnly: true, user, tenant });
  const view = await snapshot(user, tenant, req.get("X-BM-Client") === "native");
  if (req.get("X-BM-Client") === "native" && tenant.features.retail &&
      ["owner", "manager", "floor", "cashier", "packer"].includes(user.role)) {
    const detail = ["owner", "manager", "floor"].includes(user.role);
    const lots = await transaction(tenant.id, (q) =>
      q.find("lots", {quantity: {$gt: 0}}, {expiry: 1},
        detail ? "id product_id batch expiry quantity bins" : "product_id expiry quantity"));
    // The 12-hour offline window can cross one business midnight. Give the
    // register totals for both days without exposing shelf or batch details.
    const day = new Date(Date.now()+19800000).toISOString().slice(0,10);
    const units = new Map<string, {today:number; tomorrow:number}>();
    for (const lot of lots) {
      const expiry = lot.expiry?.slice(0,10);
      if (expiry != null && expiry < day) continue;
      const counts = units.get(lot.product_id) ?? {today:0,tomorrow:0};
      const amount = Math.round(lot.quantity*1000);
      counts.today += amount;
      if (expiry == null || expiry > day) counts.tomorrow += amount;
      units.set(lot.product_id,counts);
    }
    const products = view.products.map(product=>{
      const counts = units.get(product.id);
      return {...product,stockDay:day,availableToday:(counts?.today??0)/1000,
        availableTomorrow:(counts?.tomorrow??0)/1000};
    });
    return res.json({...view,products,...(detail ? {lots} : {})});
  }
  res.json(view);
});
app.post("/api/action/:kind", async (req, res) => {
  const { user, tenant } = ctx(res);
  if (req.body.tenant !== tenant.id || req.body.actor !== user.id)
    throw Error("Workspace or operator changed");
  const result = await perform(
    user,
    tenant,
    req.params.kind,
    req.body.input,
    req.body.id,
    req.app.locals.media,
  );
  res.json(result);
  if (res.locals.sheetStore) return;
  if (
    ["event", "deleteEvent", "restoreEvent", "issue"].includes(req.params.kind)
  )
    notifyProgramme(req.params.kind !== "issue");
  void notify(tenant.id);
});
app.post("/api/register/receipt", async (req, res) => {
  const { user, tenant } = ctx(res);
  allow(user, ["owner", "cashier", "manager"]);
  const input = z
    .string()
    .trim()
    .min(1)
    .max(3000)
    .parse(req.body.code)
    .split("/r/")
    .pop()!;
  let field = "reference",
    value = input.replace(/^#/, "").toUpperCase();
  if (input.startsWith("tm1.")) {
    const claim = open(input, "receipt");
    if (claim.t !== tenant.id) throw Error("Receipt unavailable");
    field = "id";
    value = claim.id;
  }
  const [sale] = await transaction(tenant.id, (q) =>
    q.sales({
      [field]: value,
      ...(user.role === "cashier" ? { cashier_id: user.id } : {}),
      channel: { $in: salesChannels(tenant) },
    }),
  );
  if (!sale) throw Error("Receipt unavailable");
  res.json(sale);
});
app.get("/api/barcode", async (req, res) => {
  const { tenant, user } = ctx(res);
  allow(user, ["owner", "manager", "cashier", "packer", "floor"]);
  const type = z.enum(["ean13", "upca", "code128"]).parse(req.query.type),
    text = z.string().min(1).max(100).parse(req.query.value);
  res.type("png").send(
    await bwipjs.toBuffer({
      bcid: type,
      text,
      scale: 3,
      height: 10,
      includetext: true,
      backgroundcolor: "ffffff",
      padding: 8,
    }),
  );
});
app.post("/api/verify-ticket", async (req, res) => {
  const { user, tenant } = ctx(res);
  allow(user, ["owner", "manager", "gate"]);
  if (!tenant.features.events) throw Error("Feature disabled");
  const event_id = req.get("X-BM-Client") === "native" && req.body.event_id === ""
    ? user.event_id
    : z.string().min(1).max(250).parse(req.body.event_id);
  res
    .set("Cache-Control", "no-store")
    .json(
      await transaction(tenant.id, (q) =>
        scanTicket(
          q,
          tenant.id,
          user.event_id,
          { token: req.body.token, event_id },
          false,
        ),
      ),
    );
});
app.get("/api/passlist/:event", async (req, res) => {
  const { user, tenant } = ctx(res);
  allow(user, ["owner", "gate", "manager"]);
  if (!tenant.features.events) throw Error("Feature disabled");
  if (user.event_id && user.event_id !== req.params.event)
    throw Error("Permission denied");
  const rows = await transaction(tenant.id, (q) =>
    q.ticket(
      { event_id: req.params.event },
      "id holder digest shortHash tier admit used_at gate",
    ),
  );
  res.set("Cache-Control", "private, no-store").json(rows);
});
app.get("/api/tokens/:type/:id", async (req, res) => {
  const { user, tenant } = ctx(res);
  const type = z.enum(["receipt", "order", "loyalty"]).parse(req.params.type);
  allow(
    user,
    type === "receipt"
      ? ["owner", "manager", "cashier"]
      : type === "order"
        ? ["owner", "manager", "packer"]
        : ["owner", "manager", "cashier", "floor"],
  );
  if (
    (type === "order" && !tenant.features.commerce) ||
    (type === "loyalty" && !tenant.features.retail)
  )
    throw Error("Feature disabled");
  const table = { receipt: "sales", order: "orders", loyalty: "customers" }[
    type
  ];
  if (
    !(
      await transaction(tenant.id, (q) =>
        type === "receipt"
          ? q.find("sales", {
              id: req.params.id,
              ...(user.role === "cashier" ? { cashier_id: user.id } : {}),
              channel: { $in: salesChannels(tenant) },
            })
          : q.find(table, { id: req.params.id }),
      )
    ).length
  )
    throw Error("Record unavailable");
  res.json({
    token: seal({
      t: tenant.id,
      id: req.params.id,
      p: type,
      exp: Date.now() + 365 * 86400000,
    }),
  });
});
app.post("/api/loyalty", async (req, res) => {
  const { user, tenant } = ctx(res);
  allow(user, ["owner", "manager", "cashier", "floor"]);
  if (!tenant.features.retail) throw Error("Feature disabled");
  const v = open(z.string().max(3000).parse(req.body.token), "loyalty");
  if (v.t !== tenant.id) throw Error("Invalid loyalty card");
  res.json({ id: v.id });
});
app.post("/api/settings", async (req, res) => {
  const { user, tenant } = ctx(res);
  allow(user, ["owner", "manager"]);
  const colors = z.string().regex(/^#[0-9a-fA-F]{6}$/);
  const schema = z.object({
    name: z.string().trim().min(1).max(80),
    brand: z.object({
      invoice: z
        .object({
          legal: z.string().max(140).optional(),
          cin: z.string().max(45).optional(),
          fssai: z.string().max(45).optional(),
          place: z.string().max(80).optional(),
          store: z.string().max(40).optional(),
          pos: z.string().max(40).optional(),
          terms: z.string().max(700).optional(),
          support: z.string().max(180).optional(),
          fields: z
            .array(
              z.object({
                key: z.string().refine((k) => Object.hasOwn(labels, k)),
                label: z.string().trim().max(120),
                hidden: z.boolean().optional(),
              }),
            )
            .min(1)
            .max(60)
            .refine(
              (a) =>
                a.some((f) => !f.hidden) &&
                new Set(a.filter((f) => f.key !== "custom").map((f) => f.key))
                  .size === a.filter((f) => f.key !== "custom").length,
            ),
        })
        .optional(),
      couponCode: z
        .string()
        .trim()
        .toUpperCase()
        .regex(/^[A-Z0-9_-]{0,32}$/)
        .optional(),
      couponPercent: z.coerce.number().min(0).max(100).optional(),
      upi: z
        .string()
        .max(150)
        .regex(/^$|^[a-zA-Z0-9._-]+@[a-zA-Z0-9.-]+$/)
        .optional(),
      primary: colors,
      secondary: colors,
      currency: z.enum(["INR"]).optional(),
      taxSystem: z
        .enum([
          "Sales tax",
          "VAT",
          "GST",
          "GST (intra-state)",
          "GST (inter-state)",
        ])
        .optional(),
      logo: z
        .union([
          z
            .string()
            .url()
            .regex(/^https:\/\//),
          z.literal(""),
        ])
        .optional(),
      domain: z
        .string()
        .regex(/^$|^([a-z0-9-]+\.)+[a-z]{2,}$/i)
        .optional(),
      address: z.string().max(180),
      taxId: z.string().max(64),
      footer: z.string().max(180),
      template: z
        .array(z.enum(["Brand", "Items", "Tax summary", "QR code", "Footer"]))
        .length(5)
        .refine((a) => new Set(a).size === 5),
    }),
  });
  const a = schema.parse(req.body);
  a.brand.taxId = checkTaxId(
    a.brand.taxId,
    a.brand.taxSystem || "",
    tenant.brand,
  );
  if (!user.agency && (a.brand.domain || "") !== (tenant.brand.domain || ""))
    throw Error("Contact the platform owner to change domains");
  if (
    user.role === "manager" &&
    (a.name !== tenant.name ||
      Object.keys(a.brand).some(
        (k) =>
          k !== "template" &&
          JSON.stringify((a.brand as any)[k]) !==
            JSON.stringify(tenant.brand[k]),
      ))
  )
    throw Error("Permission denied");
  await transaction(null, async (q) => {
    if (
      (a.brand.currency || "INR") !== (tenant.brand.currency || "INR") &&
      (await q.find("sales", { tenant_id: tenant.id }, {}, "id", 1)).length
    )
      throw Error("Select a currency before recording the first sale");
    await q.change(
      "tenants",
      { id: tenant.id },
      { $set: { name: a.name, brand: a.brand } },
    );
    await audit(q, tenant.id, user.id, "settings", tenant.id);
  });
  res.json({ ok: true });
});
app.get("/api/agency", async (_req, res) => {
  const { user } = ctx(res);
  if (
    user.role !== "owner" ||
    !user.agency ||
    res.locals.user.platform_role !== "SUPER_ADMIN" ||
    res.locals.user.support
  )
    throw Error("Permission denied");
  res.json({
    tenants: await query.businesses(),
    calls,
    uptime: process.uptime(),
    db: "Connected",
    sessions: "MongoDB",
  });
});
app.post("/api/agency", async (req, res) => {
  const { user } = ctx(res);
  if (
    user.role !== "owner" ||
    !user.agency ||
    res.locals.user.platform_role !== "SUPER_ADMIN" ||
    res.locals.user.support
  )
    throw Error("Permission denied");
  if (req.body.create) {
    const a = z
      .object({
        name: z.string().trim().min(1).max(80),
        slug: z.string().regex(/^[a-z0-9-]{2,50}$/),
        owner: z.string().min(1).max(80),
        email: z.string().email(),
        password: z.string().min(12).max(128),
      })
      .parse(req.body);
    await transaction(null, async (q) => {
      const id = randomUUID();
      await createTenant(q, id, a.name, a.slug, a.owner, a.email, a.password);
      await audit(q, id, user.id, "tenant.create", id);
    });
  } else {
    const a = z
      .object({
        id: z.string(),
        plan: z.enum(plans),
        monthly_fee: z.number().int().nonnegative().optional(),
        features: z.object({
          retail: z.boolean(),
          commerce: z.boolean(),
          events: z.boolean(),
        }),
        domain: z
          .string()
          .regex(/^$|^([a-z0-9-]+\.)+[a-z]{2,}$/i)
          .optional(),
        primary: z
          .string()
          .regex(/^#[a-f\d]{6}$/i)
          .optional(),
        secondary: z
          .string()
          .regex(/^#[a-f\d]{6}$/i)
          .optional(),
        logo: z
          .union([
            z
              .string()
              .url()
              .regex(/^https:\/\//),
            z.literal(""),
          ])
          .optional(),
        footer: z.string().max(180).optional(),
      })
      .parse(req.body);
    const { id, plan, features, monthly_fee, ...branding } = a;
    await transaction(null, async (q) => {
      await q.change(
        "tenants",
        { id },
        {
          $set: {
            plan,
            ...(plan !== "Growth" ? { google_extras: 0 } : {}),
            features,
            ...Object.fromEntries(
              Object.entries(branding).map(([k, v]) => ["brand." + k, v]),
            ),
            ...(monthly_fee == null ? {} : { monthly_fee }),
          },
        },
      );
      await audit(q, id, user.id, "tenant.update", id);
    });
  }
  res.json({ ok: true });
});
app.post("/api/payment-link", async (req, res) => {
  const { user, tenant } = ctx(res);
  if (!tenant.features.commerce) throw Error("Feature disabled");
  res.json(
    await orderPayment(
      user,
      z.string().parse(req.body.order_id),
      z.enum(["Stripe", "Razorpay"]).parse(req.body.provider),
    ),
  );
});
app.get("/api/lots/:id", async (req, res) => {
  const { user, tenant } = ctx(res);
  allow(user, ["owner", "manager", "floor"]);
  if (!tenant.features.retail) throw Error("Feature disabled");
  res.json(
    await transaction(tenant.id, (q) =>
      q.find("lots", { product_id: req.params.id }),
    ),
  );
});
app.use("/api", (_req, res) =>
  res.status(404).json({ error: "Unknown API route" }),
);
app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  if (isSheetFailure(err)) return res.status(503).json({error:"Workspace changed or disconnected. Retry sync."});
  if (err.code === 11000)
    return res.status(409).json({
      error: err.keyPattern?.slug
        ? "That event address is already taken. Choose another one."
        : "This unique value is already in use",
    });
  if (err instanceof MongoError) {
    console.error("Database request failed", databaseFailure(err));
    return res.set("Retry-After", "2").status(503).json({
      error:
        "The workspace is temporarily unavailable. Please try again shortly.",
    });
  }
  let msg =
    err instanceof ZodError
      ? err.issues
          .map((i) => (i.path.join(".") || "Field") + " " + i.message)
          .join(", ")
      : err.message || "Request failed";
  res.status(msg === "Permission denied" ? 403 : 400).json({ error: msg });
});
