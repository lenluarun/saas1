import { rateEditor } from "./featurePricing";
import { mobile } from "../shared/model";
import { notify } from "./live";
import { agreements } from "./agreements";
import { editor } from "./homepage";
import { annualPrice, monthlyContract } from "../shared/workspacePlans";
import { platformOwner } from "./installation";
import { digest, protect, reveal, checkPassword } from "./crypto";
import { limited, verifyFactor } from "./security";
import { eventOffice } from "./studio";
import { Router } from "express";
import { z } from "zod";
import { randomBytes, randomUUID } from "node:crypto";
import { query, database, dayStart, audit, transaction } from "./db";
import { sessions } from "./sessions";
import { connections } from "./integrations";
export const plans = [
  "Free",
  "Starter",
  "Growth",
  "Professional",
  "Enterprise",
  "Custom",
] as const;
const name = z.string().trim().min(1).max(100);
const fee = z.number().int().min(0).max(1000000000);
const features = z.object({
  retail: z.boolean(),
  commerce: z.boolean(),
  events: z.boolean(),
});
const planSchema = z.object({
  name: z.enum(plans),
  monthly: fee,
  annual: fee,
  discount: z.number().min(0).max(100).nullable().default(null),
  trialDays: fee.max(365),
  features,
  limits: z.object({
    staff: fee.nullable(),
    products: fee.nullable(),
    invoices: fee.nullable(),
    events: fee.nullable(),
    tickets: fee.nullable(),
    branches: fee.nullable(),
  }),
});
export const owner = Router();
owner.use((_req, res, next) => {
  if (
    res.locals.user.platform_role !== "SUPER_ADMIN" ||
    !res.locals.user.agency ||
    res.locals.user.role !== "owner" ||
    res.locals.user.support
  )
    return res.status(403).json({ error: "Platform access required" });
  next();
});
owner.use(editor);
owner.use(rateEditor);
owner.use("/organizers/:tenant", async (req, res, next) => {
  const [tenant] = await query.find("tenants", { id: req.params.tenant });
  if (!tenant) throw Error("Business unavailable");
  const actor = res.locals.user;
  res.locals.platformActor = actor;
  res.locals.user = {
    ...actor,
    tenant_id: tenant.id,
    id: actor.tenant_id + "/" + actor.id,
    agency: false,
  };
  res.locals.tenant = tenant;
  next();
});
owner.use("/organizers/:tenant/agreements", agreements());
owner.use("/organizers/:tenant", eventOffice());
const resources: Record<string, string> = {
  notifications: "email message created_at",
  staff:
    "tenant_id id name role platform_role email department last_login last_seen agency",
  portal_accounts: "id name email role company last_login last_seen",
  customers:
    "tenant_id id name email points wallet archived_at profile_version",
  sales: "tenant_id id reference channel customer total status created_at",
  payments: "tenant_id sale_id method amount",
  gateway_sessions: "tenant_id order_id provider state",
  bills: "tenant_id id reference total updated_at paid_at",
  events: "tenant_id id name venue starts_at ends_at",
  orders: "tenant_id id reference customer status created_at",
  bookings: "tenant_id id state event_id quantity provider created_at",
  products: "tenant_id name sku barcode category stock price",
  tickets: "tenant_id id event_id tier admit used_at gate",
  returns: "tenant_id sale_id state reason created_at",
  audit: "tenant_id actor action subject created_at",
  outbox: "tenant_id kind state attempts next_attempt",
  login_history: "email success agent unusual created_at",
  sessions: "tenant user kind seen expires device",
  branches: "tenant_id name address",
};
owner.get("/records/:table", async (req, res) => {
  const table = req.params.table;
  if (!Object.hasOwn(resources, table)) throw Error("Unknown report");
  const { page, order, sort, search, tenant } = z
    .object({
      page: z.coerce.number().int().min(1).max(10000).default(1),
      order: z.enum(["1", "-1"]).default("-1"),
      sort: z.string().optional(),
      search: z.string().max(90).default(""),
      tenant: z.string().max(100).optional(),
    })
    .parse(req.query);
  const fields = resources[table].split(" ");
  const key = sort && fields.includes(sort) ? sort : "_id";
  const filter: any =
    table === "sessions" ? { expires: { $gt: new Date() } } : {};
  if (tenant && fields.includes("tenant_id")) filter.tenant_id = tenant;
  if (search)
    filter.$or = fields.map((k) => ({
      [k]: {
        $regex: search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
        $options: "i",
      },
    }));
  const c = database().collection(table);
  const rows = await c
    .find(filter, {
      projection: { _id: 0, ...Object.fromEntries(fields.map((k) => [k, 1])) },
    })
    .sort({ [key]: order === "1" ? 1 : -1, _id: order === "1" ? 1 : -1 })
    .skip(25 * (page - 1))
    .limit(25)
    .toArray();
  res.json({ fields, rows, total: await c.countDocuments(filter) });
});
owner.get("/overview", async (req, res) => {
  const days = z.coerce
    .number()
    .int()
    .min(1)
    .max(90)
    .default(30)
    .parse(req.query.days);
  // Settings, report tables and editors don't need the dashboard aggregates.
  const section = req.query.section;
  if (
    section === "directory" ||
    section === "businesses" ||
    section === "settings"
  ) {
    const [tenants, configured, integrations, pending] = await Promise.all([
      section === "businesses"
        ? query.businesses()
        : query.find("tenants", {}, { name: 1 }, "id name"),
      query.find("plans", { name: { $in: [...plans] } }),
      section === "settings" ? connections(res.locals.tenant.id) : {},
      section === "businesses"
        ? query.find("notifications", {
            "workspaceRequest.id": { $exists: true },
            "workspaceRequest.decision": { $exists: false },
          }, { created_at: 1 }, "workspaceRequest created_at email")
        : [],
    ]);
    return res.json({
      tenants,
      pending,
      configured,
      plans,
      integrations,
      release: process.env.RELEASE || "Local",
      runtime: process.env.EDGE_RUNTIME === "1" ? "Workers" : "Node.js",
      checked: new Date(),
    });
  }
  const [tenants, configured, integrations] = await Promise.all([
    query.businesses(),
    query.find("plans", { name: { $in: [...plans] } }),
    connections(res.locals.tenant.id),
  ]);
  const active = tenants.filter(
    (t) => t.status === "active" && (!t.expires || t.expires > new Date()),
  );
  const mrr = active.reduce((s, t) => s + monthlyContract(t), 0);
  const counts: Record<string, number> = {};
  const collections = [
    "staff",
    "portal_accounts",
    "customers",
    "orders",
    "sales",
    "bills",
    "tickets",
    "events",
    "products",
    "bill_archive",
  ];
  // Batch independent reads without consuming the whole Worker connection pool.
  for (let i = 0; i < collections.length; i += 3) {
    await Promise.all(
      collections.slice(i, i + 3).map(async (k) => {
        counts[k] = await database()
          .collection(k)
          .countDocuments(k === "products" ? { catalog_kind: "retail" } : {});
      }),
    );
  }
  const [[online], volume, [outstanding]] = await Promise.all([
    sessions()
      .aggregate([
        {
          $match: {
            expires: { $gt: new Date() },
            seen: { $gte: new Date(Date.now() - 65000) },
          },
        },
        {
          $group: { _id: { tenant: "$tenant", user: "$user", kind: "$kind" } },
        },
        { $count: "n" },
      ])
      .toArray(),
    database()
      .collection("sales")
      .aggregate([
        { $match: { created_at: { $gte: dayStart(days * 2 - 1) } } },
        {
          $group: {
            _id: {
              $dateToString: {
                date: "$created_at",
                timezone: "Asia/Kolkata",
                format: "%Y-%m-%d",
              },
            },
            volume: {
              $sum: {
                $cond: [
                  { $eq: ["$status", "Refunded"] },
                  0,
                  { $subtract: ["$total", { $ifNull: ["$refundTotal", 0] }] },
                ],
              },
            },
            refunds: {
              $sum: {
                $cond: [
                  { $eq: ["$status", "Refunded"] },
                  "$total",
                  { $ifNull: ["$refundTotal", 0] },
                ],
              },
            },
          },
        },
      ])
      .toArray(),
    database()
      .collection("bills")
      .aggregate([
        { $match: { paid_at: null } },
        { $group: { _id: null, total: { $sum: "$total" } } },
      ])
      .toArray(),
  ]);
  const trend = Array.from({ length: days * 2 }, (_, i) => {
    const date = new Date(+dayStart(days * 2 - 1 - i) + 19800000)
      .toISOString()
      .slice(0, 10);
    const row = volume.find((v) => v._id === date);
    return { date, volume: row?.volume || 0, refunds: row?.refunds || 0 };
  });
  res.json({
    tenants,
    active: active.length,
    mrr,
    configured,
    plans,
    online: online?.n || 0,
    counts,
    trend,
    outstanding: outstanding?.total || 0,
    release: process.env.RELEASE || "Local",
    integrations,
    runtime: process.env.EDGE_RUNTIME === "1" ? "Workers" : "Node.js",
    checked: new Date(),
  });
});
owner.post("/plan", async (req, res) => {
  const plan = planSchema.parse(req.body);
  if (plan.discount != null)
    plan.annual = fee.parse(annualPrice(plan.monthly, plan.discount));
  const actor = res.locals.user;
  await transaction(null, async (q) => {
    await q.change("plans", { name: plan.name }, { $set: plan }, true);
    await audit(q, actor.tenant_id, actor.id, "plan.edited", plan.name);
  });
  res.json({ ok: true });
});
owner.post("/business", async (req, res) => {
  const { id, google_extras, paymentConfirmed, approveRequest, ...update } = z
    .object({
      id: name,
      name,
      plan: z.enum(plans),
      features,
      status: z.enum(["active", "suspended", "archived"]),
      monthly_fee: fee,
      contract: z.string().trim().max(100).optional(),
      billing_cycle: z.enum(["monthly", "yearly"]).optional(),
      annual_discount: z.number().min(0).max(100).optional(),
      google_extras: z
        .number()
        .int()
        .nonnegative()
        .max(Math.floor(Number.MAX_SAFE_INTEGER / 50000) - 20001)
        .optional(),
      paymentConfirmed: z.boolean().optional(),
      approveRequest: z.string().uuid().optional(),
      expires: z.string().datetime().nullable(),
    })
    .parse(req.body);
  const actor = res.locals.user;
  if (id === actor.tenant_id && (update.status !== "active" || update.expires))
    throw Error("Keep the platform account active");
  await transaction(null, async (q) => {
    const [previous] = await q.find(
      "tenants",
      { id },
      {},
      "plan google_extras",
    );
    if (!previous) throw Error("Business unavailable");
    const prior = previous.plan === "Growth" ? previous.google_extras || 0 : 0;
    if (google_extras && update.plan !== "Growth")
      throw Error("Paid Google accounts are only available on Growth.");
    const extra = update.plan === "Growth" ? (google_extras ?? prior) : 0;
    if (extra > prior && !paymentConfirmed)
      throw Error("Confirm payment before activating extra accounts.");
    const rows = await q.change(
      "tenants",
      { id },
      {
        $set: {
          ...update,
          google_extras: extra,
          expires: update.expires ? new Date(update.expires) : null,
        },
      },
    );
    if (!rows.length) throw Error("Business unavailable");
    if (approveRequest) {
      if (update.status !== "active" || (update.expires && new Date(update.expires) <= new Date()))
        throw Error("Choose active access and a valid expiry before approving.");
      const reviewer = actor.tenant_id + "/" + actor.id;
      // A stale or cross-business approval must roll back the subscription too.
      const [resolved] = await q.change("notifications", {
        "workspaceRequest.id": approveRequest,
        "workspaceRequest.tenant": id,
        "workspaceRequest.decision": { $exists: false },
      }, { $set: {
        "workspaceRequest.decision": "approved",
        "workspaceRequest.reviewedBy": reviewer,
        "workspaceRequest.reviewedAt": new Date(),
        "workspaceRequest.plan": update.plan,
      } });
      if (!resolved) throw Error("Request already reviewed or unavailable.");
      await audit(q, id, reviewer, "workspace.approved", approveRequest);
    }
    if (extra !== prior)
      await audit(
        q,
        id,
        actor.tenant_id + "/" + actor.id,
        "workspace.extras",
        prior + " → " + extra,
      );
    await audit(
      q,
      id,
      actor.tenant_id + "/" + actor.id,
      "business." + update.status,
      id,
    );
  });
  if (update.status !== "active")
    await sessions().deleteMany({ kind: "staff", tenant: id });
  res.json({ ok: true });
});
// This grant is bound to a single secondary business. Only a hash is stored.
// Keep the original owner, password, factors and sessions intact.
owner.post("/business-owner-invite", async (req, res) => {
  const actor = res.locals.user;
  const { id, email, password, code } = z
    .object({
      id: name,
      email: z.string().trim().email().max(250).toLowerCase(),
      password: z.string().min(1).max(128),
      code: z.string().trim().max(32).default(""),
    })
    .strict()
    .parse(req.body);
  if (id === actor.tenant_id || (actor.department || "all") !== "all")
    throw Error("Permission denied");
  if (await limited("owner-grant/" + actor.tenant_id + "/" + actor.id, 8))
    throw Error("Try again later");
  const [issuer] = await query.find("staff", {
    tenant_id: actor.tenant_id,
    id: actor.id,
    ...platformOwner,
  });
  if (
    !issuer ||
    !(await checkPassword(password, issuer.password)) ||
    !(await verifyFactor(issuer, code))
  )
    throw Error("Check your password and authentication code");
  const token = randomBytes(24).toString("hex"),
    inviteId = randomUUID();
  const expires = new Date(Date.now() + 3600000);
  await transaction(null, async (q) => {
    const [tenant] = await q.find("tenants", { id, status: "active" });
    if (
      !tenant ||
      (tenant.expires && tenant.expires <= new Date()) ||
      (await q.find("staff", { tenant_id: id, ...platformOwner }, {}, "id", 1))
        .length
    )
      throw Error("Choose an active secondary business");
    if ((await q.find("staff", { email }, {}, "id", 1)).length)
      throw Error("This email already has a staff account");
    const shop = q.scoped(id);
    await shop.insert("invites", {
      tenant_id: id,
      id: inviteId,
      issuer: actor.id,
      issuer_tenant: actor.tenant_id,
      email,
      role: "owner",
      department: "all",
      hash: digest(token),
      used: false,
      expires,
    });
    await audit(
      shop,
      id,
      actor.tenant_id + "/" + actor.id,
      "business.owner.invited",
      inviteId,
    );
  });
  res.json({ token, expires });
});
const customerKey = { tenant_id: name, id: name };
const customerRevision = {
  ...customerKey,
  profile_version: z.number().int().nonnegative(),
};
const contact = {
  name,
  email: z.union([z.string().trim().email().max(250), z.literal("")]),
};
// Keep phone numbers out of the platform-wide directory and CSV export.
owner.get("/customer", async (req, res) => {
  const key = z.object(customerKey).strict().parse(req.query);
  const [row] = await query.find(
    "customers",
    key,
    {},
    "tenant_id id name email phone profile_version archived_at",
  );
  if (!row) return res.status(404).json({ error: "Customer unavailable" });
  res.json(row);
});
owner.post("/customer", async (req, res) => {
  const input = z
    .discriminatedUnion("action", [
      z
        .object({
          action: z.literal("create"),
          tenant_id: name,
          ...contact,
          phone: z
            .string()
            .trim()
            .regex(/^\+?[0-9 ()-]{7,22}$/),
        })
        .strict(),
      z
        .object({ action: z.literal("edit"), ...customerRevision, ...contact })
        .strict(),
      z.object({ action: z.literal("archive"), ...customerRevision }).strict(),
      z.object({ action: z.literal("restore"), ...customerRevision }).strict(),
    ])
    .parse(req.body);
  const actor = res.locals.user,
    tenant = input.tenant_id;
  const id = input.action === "create" ? randomUUID() : input.id;
  await transaction(null, async (all) => {
    const [business] = await all.find("tenants", {
      id: tenant,
      status: "active",
    });
    if (!business || (business.expires && business.expires <= new Date()))
      throw Error("Choose an active business");
    const q = all.scoped(tenant);
    if (input.action === "create") {
      const number = mobile(input.phone);
      if (!/^[1-9]\d{6,14}$/.test(number))
        throw Error("Check the phone number and country code");
      if (
        (
          await q.find(
            "customers",
            { phone: { $in: ["+" + number, number, input.phone] } },
            {},
            "id",
            1,
          )
        ).length
      )
        throw Error(
          "This number is already registered. Check archived customers too.",
        );
      await q.insert("customers", {
        id,
        name: input.name,
        email: input.email,
        phone: "+" + number,
        profile_version: 1,
      });
    } else {
      // Phone identifies the loyalty account. Never move credit, points or sales
      // between people. Restoring keeps the same ID and transaction history.
      const profile =
        input.action === "edit"
          ? { name: input.name, email: input.email }
          : { archived_at: input.action === "archive" ? new Date() : null };
      const [row] = await q.change(
        "customers",
        {
          id,
          profile_version: input.profile_version || { $in: [0, null] },
          archived_at: input.action === "restore" ? { $ne: null } : null,
        },
        { $set: profile, $inc: { profile_version: 1 } },
      );
      if (!row)
        throw Error("Customer changed or unavailable. Refresh and try again.");
    }
    await audit(
      q,
      tenant,
      actor.tenant_id + "/" + actor.id,
      "customer." + input.action,
      id,
    );
  });
  await notify(tenant);
  res.json({ id });
});

owner.post("/branch", async (req, res) => {
  const data = z
    .object({
      tenant_id: name,
      name,
      address: z.string().trim().min(1).max(250),
    })
    .parse(req.body);
  const id = randomUUID();
  await transaction(data.tenant_id, async (q) => {
    await q.insert("branches", { ...data, id });
    await audit(
      q,
      data.tenant_id,
      res.locals.user.tenant_id + "/" + res.locals.user.id,
      "branch.created",
      id,
    );
  });
  res.json({ ok: true });
});
owner.post("/support", async (req, res) => {
  const id = name.parse(req.body.id);
  const actor = res.locals.user;
  const [t] = await query.find("tenants", { id, status: "active" });
  if (!t || id === actor.tenant_id || (t.expires && t.expires <= new Date()))
    throw Error("Select another active workspace");
  const until = new Date(Date.now() + 15 * 60000);
  await audit(
    query,
    id,
    actor.tenant_id + "/" + actor.id,
    "support.started",
    until.toISOString(),
  );
  await sessions().updateOne(
    { _id: res.locals.sid },
    { $set: { support: { id, until } } },
  );
  res.json({ ok: true });
});
owner.post("/role", async (req, res) => {
  const { tenant_id, id, role } = z
    .object({
      tenant_id: name,
      id: name,
      role: z.enum(["manager", "cashier", "floor", "gate", "packer"]),
    })
    .parse(req.body);
  await transaction(tenant_id, async (q) => {
    const changed = await q.change(
      "staff",
      { id, agency: false, role: { $ne: "owner" }, department: "all" },
      { $set: { role } },
    );
    if (!changed.length)
      throw Error(
        "Only unrestricted, non-owner staff roles can be reassigned here",
      );
    await audit(
      q,
      tenant_id,
      res.locals.user.tenant_id + "/" + res.locals.user.id,
      "staff.role." + role,
      id,
    );
  });
  await sessions().deleteMany({ kind: "staff", user: id, tenant: tenant_id });
  res.json({ ok: true });
});
owner.post("/revoke", async (req, res) => {
  const device = z.string().uuid().parse(req.body.device);
  await audit(
    query,
    res.locals.tenant.id,
    res.locals.user.id,
    "session.revoked",
    device,
  );
  await sessions().deleteOne({ device });
  res.json({ ok: true });
});

const key = z
  .string()
  .trim()
  .min(8)
  .max(300)
  .regex(/^[!-~]+$/);
owner.post("/gateways", async (req, res) => {
  const { id, password, keys } = z
    .object({
      id: name,
      password: z.string().max(128),
      keys: z
        .object({
          WA_PHONE_ID: z
            .string()
            .regex(/^\d{5,30}$/)
            .optional(),
          WA_TOKEN: z
            .string()
            .min(12)
            .max(2000)
            .regex(/^[!-~]+$/)
            .optional(),
          MAIL_FROM: z.string().email().max(250).optional(),
          SMTP_URL: z
            .string()
            .url()
            .max(1500)
            .refine((v) => {
              const u = new URL(v);
              return (
                u.protocol === "smtps:" && !!u.hostname && !u.search && !u.hash
              );
            }, "Use an smtps:// URL without query parameters")
            .optional(),
          STRIPE_KEY: key.regex(/^sk_(test|live)_/).optional(),
          STRIPE_WEBHOOK_SECRET: key.regex(/^whsec_/).optional(),
          STRIPE_BOOKING_SECRET: key.regex(/^whsec_/).optional(),
          RAZORPAY_KEY: key.regex(/^rzp_(test|live)_/).optional(),
          RAZORPAY_SECRET: key.optional(),
          RAZORPAY_WEBHOOK_SECRET: key.optional(),
        })
        .strict()
        .refine((k) => Object.keys(k).length > 0),
    })
    .parse(req.body);
  const u = res.locals.user;
  if (await limited("gateways/" + u.tenant_id + "/" + u.id, 10))
    throw Error("Try again later");
  const [account] = await query.find("staff", {
    tenant_id: u.tenant_id,
    id: u.id,
  });
  if (!(await checkPassword(password, account.password)))
    throw Error("Check your password");
  await transaction(null, async (q) => {
    if (!(await q.find("tenants", { id })).length)
      throw Error("Business unavailable");
    const [row] = await q.find("integrations", { tenant_id: id });
    const previous = row?.encrypted
      ? JSON.parse(reveal(row.encrypted))
      : { tenant: id, keys: {} };
    if (previous.tenant !== id) throw Error("Check the integration settings");
    const encrypted = protect(
      JSON.stringify({ tenant: id, keys: { ...previous.keys, ...keys } }),
    );
    await q.change(
      "integrations",
      { tenant_id: id },
      { $set: { encrypted } },
      true,
    );
    await audit(
      q,
      id,
      u.tenant_id + "/" + u.id,
      "gateway.settings",
      Object.keys(keys).join(","),
    );
  });
  res.json({ ok: true });
});
