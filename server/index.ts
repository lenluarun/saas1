import "dotenv/config";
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
} from "./sessions";
import { randomUUID, timingSafeEqual } from "node:crypto";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { existsSync } from "node:fs";
import { z, ZodError } from "zod";
import bwipjs from "bwip-js/node";
import { query, transaction, audit } from "./db";
import { seed, createTenant, demo, needsSetup } from "./seed";
import { hashPassword, checkPassword, digest, open, seal } from "./crypto";
import {
  perform,
  snapshot,
  salesChannels,
  readSales,
  allow,
  base,
} from "./operations";
import { startWorker, connections } from "./integrations";
import type { Tenant, User } from "../shared/model";
import { notify, stream, listenDatabase } from "./live";
import { orderPayment, gatewayWebhook } from "./gateways";
import { bookingRoutes, bookingWebhook, seedProgramme } from "./bookings";
import { studioRoutes } from "./studio";
import { digitalRoutes, maintainBills } from "./digital";
await seed();
await seedProgramme();
await query(
  "insert into lots(tenant_id,id,product_id,batch,expiry,quantity) select p.tenant_id,p.id,p.id,coalesce(nullif(p.batch,''),'OPEN'),p.expiry,p.stock from products p where not exists(select from lots l where l.tenant_id=p.tenant_id and l.product_id=p.id) on conflict do nothing",
);
export const app = express();
const production = process.argv.includes("--production");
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
app.get("/health/ready", async (_req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    await Promise.all([query("SELECT 1"), checkSessions()]);
    res.sendStatus(200);
  } catch {
    res.sendStatus(503);
  }
});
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
app.use(express.json({ limit: "2mb" }));
let calls = 0;
app.use("/api", (req, res, next) => {
  calls++;
  res.set("Cache-Control", "no-store");
  if (
    !["GET", "HEAD"].includes(req.method) &&
    req.get("sec-fetch-site") === "cross-site"
  )
    return res.status(403).json({ error: "Cross-site request rejected" });
  if (req.method === "POST" && !req.is("application/json"))
    return res.status(415).json({ error: "JSON required" });
  next();
});
app.use("/api/public/bill", digitalRoutes());
app.use("/api/portal", bookingRoutes());
type Context = { user: User; tenant: Tenant };
const ctx = (r: Response) => r.locals as Context;
const tokenOf = (req: Request) =>
  /\btm_session=([a-f0-9]{64})\b/.exec(req.get("cookie") || "")?.[1] || "";
async function session(res: Response, row: any) {
  const token = await createSession({
    kind: "staff",
    tenant: row.tenant_id,
    user: row.id,
  });
  await query(
    "update staff set last_login=now(),last_seen=now() where tenant_id=$1 and id=$2",
    [row.tenant_id, row.id],
  );
  res.cookie("tm_session", token, {
    maxAge: sessionLifetime,
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
  });
  res.json({ ok: true });
}
app.get("/api/mode", async (req, res) => {
  const host = req.hostname.toLowerCase();
  const [t] = await query(
    "select name,brand from tenants where lower(brand->>'domain')=$1 or slug=split_part($1,'.',1)",
    [host],
  );
  res.json({ demo, brand: t || null, setup: await needsSetup() });
});
app.post("/api/setup", async (req, res) => {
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
    await query(
      "insert into staff(tenant_id,id,email,password,name,role) values('maple',$1,$2,$3,$4,$5) on conflict(tenant_id,id) do nothing",
      [
        id,
        id + "@demo.invalid",
        await hashPassword(randomUUID()),
        "Demo " + role,
        role,
      ],
    );
  await session(res, { id, tenant_id: "maple" });
});
const attempts = new Map<string, { count: number; end: number }>();
setInterval(() => {
  for (const [k, v] of attempts) if (v.end < Date.now()) attempts.delete(k);
}, 60000).unref();
app.post("/api/login", async (req, res) => {
  const key = req.ip || "",
    r = attempts.get(key);
  if (r && r.end > Date.now() && r.count >= 15)
    return res
      .status(429)
      .json({ error: "Too many sign-in attempts. Try again in 15 minutes." });
  attempts.set(
    key,
    r && r.end > Date.now()
      ? { ...r, count: r.count + 1 }
      : { count: 1, end: Date.now() + 900000 },
  );
  const { email, password } = z
    .object({ email: z.string().email(), password: z.string().max(128) })
    .parse(req.body);
  const [u] = await query("select * from staff where email=$1", [
    email.toLowerCase(),
  ]);
  if (!u || !(await checkPassword(password, u.password)))
    return res.status(401).json({ error: "Email or password is incorrect" });
  attempts.delete(key);
  await session(res, u);
});
app.post("/api/logout", async (req, res) => {
  await revokeSession("staff", tokenOf(req));
  res.clearCookie("tm_session");
  res.json({ ok: true });
});
app.get("/api/public/receipt/:token", async (req, res) => {
  const v = open(req.params.token, "receipt");
  const [t] = await query("select name,brand from tenants where id=$1", [v.t]);
  const [sale] = await transaction(v.t, (q) =>
    readSales(q, "id=$1 AND created_at>now()-interval '60 days'", [v.id]),
  );
  if (!sale) throw Error("Receipt unavailable");
  const seller = sale.seller || t;
  res.json({
    tenant: seller,
    sale: { ...sale, customer_id: undefined },
    template: seller.brand.template,
  });
});
app.post("/api/public/receipt/:token", async (req, res) => {
  const v = open(req.params.token, "receipt");
  await transaction(v.t, async (q) => {
    const [s] = await q(
      "select * from sales where id=$1 and created_at>now()-interval '60 days' for update",
      [v.id],
    );
    if (!s || s.status === "Refunded") throw Error("Receipt unavailable");
    if (req.body.action === "return") {
      const reason = z.string().trim().min(3).max(600).parse(req.body.reason);
      await q(
        "insert into returns(tenant_id,sale_id,reason) values($1,$2,$3) on conflict do nothing",
        [v.t, v.id, reason],
      );
      await q("update sales set status='Return requested' where id=$1", [v.id]);
    } else if (req.body.action === "claim") {
      if (s.loyalty_claimed) throw Error("Points have already been claimed");
      const [c] = await q("select * from customers where phone=$1", [
        z.string().max(22).parse(req.body.phone),
      ]);
      if (!c) throw Error("Loyalty account not found");
      await q("update customers set points=points+$1 where id=$2", [
        Math.floor(s.total / 100),
        c.id,
      ]);
      await q(
        "update sales set loyalty_claimed=true,customer_id=$2 where id=$1",
        [v.id, c.id],
      );
    } else throw Error("Unknown receipt action");
    await audit(q, v.t, "receipt holder", req.body.action, v.id);
  });
  res.json({ ok: true });
});
app.get("/api/public/order/:token", async (req, res) => {
  const v = open(req.params.token, "order");
  const [o] = await transaction(v.t, (q) =>
    q("select reference,tracking,status from orders where id=$1", [v.id]),
  );
  if (!o) throw Error("Order unavailable");
  res.json(o);
});
app.use("/api", async (req, res, next) => {
  const identity = await readSession(
    "staff",
    tokenOf(req),
    req.method === "POST" && req.path === "/presence",
  );
  if (!identity)
    return res.status(401).json({ error: "Sign in to your workspace" });
  const [u] = await query(
    "select id,tenant_id,role,name,agency,department from staff where tenant_id=$1 and id=$2",
    [identity.tenant, identity.user],
  );
  if (!u) return res.status(401).json({ error: "Sign in to your workspace" });
  const [t] = await query("select * from tenants where id=$1", [u.tenant_id]);
  if (u.department && u.department !== "all")
    t.features = {
      ...t.features,
      retail: t.features.retail && u.department === "grocery",
      events: t.features.events && u.department === "events",
      commerce: t.features.commerce && u.department === "business",
    };
  Object.assign(res.locals, { user: u, tenant: t });
  next();
});
app.post("/api/presence", async (_req, res) => {
  const { user } = ctx(res);
  await query("update staff set last_seen=now() where tenant_id=$1 and id=$2", [
    user.tenant_id,
    user.id,
  ]);
  res.json({ ok: true });
});
app.get("/api/presence", async (_req, res) => {
  const { user, tenant } = ctx(res);
  allow(user, ["owner", "manager"]);
  const rows = await query(
    `select * from (
 select 'staff/' || u.id id,u.name,u.role,u.last_seen,u.last_login
 from staff u where u.tenant_id=$1 and ($2='all' or u.department=$2 or u.id=$3)
 union all
 select 'portal/' || a.id,a.name,a.role,a.last_seen,a.last_login
 from portal_accounts a where $4 and exists(select 1 from bookings b where b.tenant_id=$1 and b.account_id=a.id)
 ) roster order by last_seen desc nulls last,name`,
    [
      user.tenant_id,
      user.department || "all",
      user.id,
      !!tenant.features.events,
    ],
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
app.get("/api/data", async (_req, res) => {
  const { user, tenant } = ctx(res);
  res.json(await snapshot(user, tenant));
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
  );
  res.json(result);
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
    readSales(q, field + "=$1 and channel=any($2::text[])", [
      value,
      salesChannels(tenant),
    ]),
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
app.get("/api/passlist/:event", async (req, res) => {
  const { user, tenant } = ctx(res);
  allow(user, ["owner", "gate", "manager"]);
  if (!tenant.features.events) throw Error("Feature disabled");
  const rows = await transaction(tenant.id, (q) =>
    q(
      "select t.holder,t.digest,t.tier,t.admit,t.used_at,t.gate,e.starts_at,e.ends_at from tickets t join events e on e.id=t.event_id and e.tenant_id=t.tenant_id where e.id=$1",
      [req.params.event],
    ),
  );
  res.json(rows);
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
          ? q("select id from sales where id=$1 and channel=any($2::text[])", [
              req.params.id,
              salesChannels(tenant),
            ])
          : q("select id from " + table + " where id=$1", [req.params.id]),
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
      couponCode: z
        .string()
        .trim()
        .toUpperCase()
        .regex(/^[A-Z0-9_-]{0,32}$/)
        .optional(),
      couponPercent: z.coerce.number().min(0).max(100).optional(),
      upi: z
        .string()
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
  if (
    user.role === "manager" &&
    (a.name !== tenant.name ||
      Object.keys(a.brand).some(
        (k) => k !== "template" && (a.brand as any)[k] !== tenant.brand[k],
      ))
  )
    throw Error("Permission denied");
  await transaction(null, async (q) => {
    if (
      (a.brand.currency || "INR") !== (tenant.brand.currency || "INR") &&
      (await q("select 1 from sales where tenant_id=$1 limit 1", [tenant.id]))
        .length
    )
      throw Error("Select a currency before recording the first sale");
    await q("update tenants set name=$1,brand=$2 where id=$3", [
      a.name,
      JSON.stringify(a.brand),
      tenant.id,
    ]);
    await audit(q, tenant.id, user.id, "settings", tenant.id);
  });
  res.json({ ok: true });
});
app.get("/api/agency", async (_req, res) => {
  const { user } = ctx(res);
  if (!user.agency) throw Error("Permission denied");
  res.json({
    tenants: await query(
      "select t.*,(select count(*)::int from sales s where s.tenant_id=t.id) transactions,(select coalesce(sum(total),0)::float from sales s where s.tenant_id=t.id and status<>'Refunded') volume from tenants t order by name",
    ),
    calls,
    uptime: process.uptime(),
    db: "Connected",
    sessions: process.env.MONGODB_URI ? "MongoDB" : "PostgreSQL",
  });
});
app.post("/api/agency", async (req, res) => {
  const { user } = ctx(res);
  if (!user.agency) throw Error("Permission denied");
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
        plan: z.enum(["Starter", "Growth", "Enterprise"]),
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
      await q(
        "update tenants set plan=$1,features=$2,brand=brand || $4::jsonb,monthly_fee=coalesce($5,monthly_fee) where id=$3",
        [
          plan,
          JSON.stringify(features),
          id,
          JSON.stringify(branding),
          monthly_fee ?? null,
        ],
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
      q(
        "select batch,expiry,quantity from lots where product_id=$1 order by expiry nulls last",
        [req.params.id],
      ),
    ),
  );
});
app.use("/api", (_req, res) =>
  res.status(404).json({ error: "Unknown API route" }),
);
app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof MongoError)
    return res
      .status(503)
      .json({
        error: "Sign-in service unavailable. Please try again shortly.",
      });
  let msg =
    err instanceof ZodError
      ? err.issues
          .map((i) => (i.path.join(".") || "Field") + " " + i.message)
          .join(", ")
      : err.message || "Request failed";
  if (err.code === "23505")
    msg = "This email, barcode, SKU or other unique value is already in use";
  if (err.code && /^\d{5}$/.test(err.code) && err.code !== "23505")
    msg = "The change conflicts with stored records";
  res.status(msg === "Permission denied" ? 403 : 400).json({ error: msg });
});
// A cloud bundle can be downloaded from the same authenticated preview.
if (process.env.SOURCE_ARCHIVE && existsSync(process.env.SOURCE_ARCHIVE))
  app.get("/download/saas.zip", (_req, res) =>
    res.download(process.env.SOURCE_ARCHIVE!, "saas.zip"),
  );
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (production) {
    if (!existsSync("dist/index.html")) throw Error("Run npm run build first");
    app.use(express.static("dist"));
    app.get("/{*path}", (_req, res) =>
      res.sendFile(path.resolve("dist/index.html")),
    );
  } else {
    const { createServer } = await import("vite");
    const vite = await createServer({
      server: { middlewareMode: true, allowedHosts: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  }
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || (demo ? "127.0.0.1" : "0.0.0.0");
  app.listen(port, host, () =>
    console.log("Lenlu BM is ready at http://" + host + ":" + port),
  );
  startWorker();
  maintainBills();
  listenDatabase();
}
