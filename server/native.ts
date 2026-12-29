import { Router } from "express";
import { z } from "zod";
import { resources } from "./nativeResources";
import { createHash, randomUUID } from "node:crypto";
import { audit, connection, dayStart, query, transaction } from "./db";
import { edition } from "./nativeEdition";
import { digest, journalKey } from "./crypto";
import { limited } from "./security";
import {
  calculate,
  roleLabels,
  type Product,
  type Tenant,
  type User,
} from "../shared/model";
import { checkTaxId, hsnReport } from "../shared/gst";
import { defaultFields } from "../shared/invoice";
import { quoteReturn } from "../shared/returns";
import { googleAllowance } from "../shared/workspacePlans";
import { salesChannels } from "./operations";
import { googleScript } from "../shared/google";

const manager = (u: User) => u.role === "owner" || u.role === "manager";
export const billingOwner = (u: User) =>
  u.role === "owner" &&
  !u.agency &&
  !u.event_id &&
  (u.department || "all") === "all";

// Each package describes native screens, their operations and the metrics
// they contribute. Package bytes contain no credentials or customer records.
export function packagesFor(t: Tenant, u: User) {
  const result: Record<string, string> = {};
  function core(
    id: string,
    title: string,
    screens: string[],
    metrics: string[],
    contents: object = {},
  ) {
    result[id] = JSON.stringify({
      schema: 1,
      id,
      title,
      screens,
      metrics,
      ...contents,
    });
  }
  if (u.agency || "support" in u) return result;
  if (
    t.features.retail &&
    (manager(u) || ["cashier", "floor"].includes(u.role))
  ) {
    core(
      "retail",
      "Retail & billing",
      u.role === "cashier"
        ? ["sale"]
        : ["sale", "inventory", "putAway", ...(manager(u) ? ["receive"] : [])],
      u.role === "cashier" ? ["receipts"] : ["products", "low"],
      manager(u)
        ? {
            forms: [
              {
                parent: "inventory",
                action: "product",
                title: "Add product",
                success: "Product saved.",
                defaults: { symbology: "code128" },
                fields: [
                  ["name", "Product name"],
                  ["sku", "SKU"],
                  ["barcode", "Barcode"],
                  ["hsn", "HSN / SAC"],
                  ["category", "Category", "text", "General"],
                  ["unit", "Sell by", "unit"],
                  ["price", "Selling price (₹)", "paise"],
                  ["tax", "Tax (%)", "paise", "0"],
                  ["stock", "Opening stock", "number", "0"],
                  ["reorder", "Reorder point", "number", "0"],
                  ["batch", "Batch", "text", "OPEN"],
                ],
              },
            ],
          }
        : {},
    );
  }
  if (t.features.commerce && (manager(u) || u.role === "packer"))
    core(
      "commerce",
      "Online orders",
      ["orders", "pack"],
      ["orders", "packing"],
      manager(u)
        ? {
            forms: [
              {
                parent: "orders",
                action: "newOrder",
                title: "New order",
                success: "Order created.",
                fields: [
                  ["customer", "Customer"],
                  ["address", "Delivery address"],
                  ["items", "Product", "line"],
                ],
              },
            ],
          }
        : {},
    );
  if (t.features.events && (manager(u) || u.role === "gate"))
    core(
      "events",
      "Events & ticketing",
      ["events", "checkin", ...(manager(u) && !u.event_id ? ["bookings"] : [])],
      ["events"],
      manager(u) && !u.event_id
        ? {
            forms: [
              {
                parent: "events",
                action: "event",
                title: "Create private event",
                success: "Private event saved.",
                defaults: { questions: [], publish: false },
                fields: [
                  ["name", "Event name"],
                  ["venue", "Venue"],
                  ["starts_at", "Starts", "date"],
                  ["ends_at", "Ends", "date"],
                  ["tiers", "Admission", "tier"],
                ],
              },
            ],
          }
        : {},
    );
  if (manager(u)) {
    core(
      "studio",
      "Workspace tools",
      [
        "bills",
        "studio",
        "settings",
        ...(result.retail || result.commerce ? ["customers"] : []),
      ],
      [],
      {
        forms:
          result.retail || result.commerce
            ? [
                {
                  parent: "customers",
                  action: "customer",
                  title: "Add customer",
                  success: "Customer saved.",
                  fields: [
                    ["name", "Name"],
                    ["phone", "Mobile number"],
                    ["email", "Email"],
                  ],
                },
              ]
            : [],
      },
    );
  }
  if (u.role === "owner")
    core(
      "reports",
      "Business reports",
      ["home", "receipts"],
      ["revenue", "receipts", "average", "activeCustomers"],
    );
  const allowance = googleAllowance(t.plan, t.google_extras);
  if (billingOwner(u) && allowance !== 0)
    core("google", "Google Workspace", ["google"], [], {
      sheets: googleScript("__BM_ORIGIN__", "__BM_ONE_TIME_KEY__", false),
      mail: googleScript("__BM_ORIGIN__", "__BM_ONE_TIME_KEY__", true),
    });
  return result;
}

export function licenseWindow(
  expires: Date | string | null | undefined,
  now = Date.now(),
) {
  const remaining = expires ? +new Date(expires) - now : Infinity;
  return remaining <= 0
    ? "expired"
    : remaining <= 86400000
      ? "last-day"
      : remaining <= 2 * 86400000
        ? "two-days"
        : "active";
}

export async function requestPlan(t: Tenant, u: User, request: string) {
  if (!billingOwner(u)) throw Error("Permission denied");
  if (await limited("native-plan/" + t.id, 6))
    throw Error("Please wait before requesting another change");
  const [staff] = await query.find(
    "staff",
    { tenant_id: t.id, id: u.id },
    {},
    "email",
  );
  if (!staff?.email) throw Error("A business email is required");
  const id = randomUUID();
  await transaction(null, async (q) => {
    await q.insert("notifications", {
      email: staff.email,
      created_at: new Date(),
      message: [
        "Workspace request · " + t.name,
        "Business ID · " + t.id,
        "Current plan · " + t.plan,
        request,
      ].join("\n"),
      workspaceRequest: { id, tenant: t.id, actor: u.id, request },
    });
    await audit(q, t.id, u.id, "workspace.request", id);
  });
  return { ok: true, id };
}

const bundles = new Map(Object.entries(resources).map(([id,encoded])=>{
  const bytes = Buffer.from(encoded,"base64");
  return [id,{bytes, sha256:createHash("sha256").update(bytes).digest("hex")}];
}));

export const native = Router();
native.use((_req, res, next) => {
  res.set("Cache-Control","private, no-store");
  const { user } = res.locals;
  if (user.agency || user.support)
    return res.status(403).json({ error: "Use a business workspace account" });
  next();
});

native.get("/manifest", async (req, res) => {
  const { tenant: t, user: u, licenseEnd, planLimits } = res.locals;
  const cores = packagesFor(t, u);
  const owner = billingOwner(u);
  res.json({
    schema: 1,
    tenant: t.id,
    actor: u.id,
    storage: edition(req) ?? (connection().control ? "sheets" : "site"),
    ...(connection().control ? {paired: !!(await query.find("integrations",{tenant_id:t.id},{},"nativeSheet"))[0]?.nativeSheet} : {}),
    ...(req.get("X-BM-Client") === "native" && (edition(req) || cores.retail || cores.events || (connection().control && (cores.studio || cores.commerce)))
      ? { journalKey: journalKey(t.id, u.id, edition(req)) }
      : {}),
    ...(cores.events ? { assignedEvent: u.event_id || "" } : {}),
    role: u.role,
    roleLabel: roleLabels[u.role as User["role"]],
    operator: u.name,
    ...(manager(u) ? { invoiceFields: defaultFields(t.brand.template) } : {}),
    owner,
    name: t.name,
    plan: t.plan,
    expires: licenseEnd ?? null,
    license: licenseWindow(licenseEnd),
    now: new Date(),
    primary: t.brand.primary,
    secondary: t.brand.secondary,
    ...(owner
      ? {
          setup: (await query.find("staff", { tenant_id: t.id, id: u.id }, {}, "native_setup"))[0]?.native_setup,
          address: t.brand.address,
          taxId: t.brand.taxId,
          upi: t.brand.upi,
          footer: t.brand.footer,
          google: googleAllowance(t.plan, t.google_extras),
          limits: planLimits,
          requests: (await query.find("notifications", {
            "workspaceRequest.tenant": t.id,
            "workspaceRequest.actor": u.id,
          }, { created_at: -1 }, "workspaceRequest created_at", 10)).map(({workspaceRequest:r,created_at})=>({
            id:r.id, request:r.request, status:r.decision || "pending", created_at,
          })),
        }
      : {}),
    packages: Object.entries(cores).map(([id, bytes]) => ({
      id,
      sha256: digest(bytes),
      resourceSha256: bundles.get(id)!.sha256,
    })),
  });
});

native.get("/resources/:id", (req,res)=>{
  const {tenant,user}=res.locals;
  const bundle=bundles.get(req.params.id);
  if (!bundle || !Object.hasOwn(packagesFor(tenant,user),req.params.id))
    return res.status(403).json({error:"Package not included"});
  res.type("application/octet-stream").send(bundle.bytes);
});

native.get("/packages/:id", (req, res) => {
  const cores = packagesFor(res.locals.tenant, res.locals.user);
  if (!Object.hasOwn(cores, req.params.id))
    return res.status(403).json({ error: "Package not included" });
  res.type("application/json").send(cores[req.params.id]);
});

native.post("/request", async (req, res) => {
  const { tenant: t, user: u } = res.locals;
  const { request } = z
    .object({ request: z.string().trim().min(3).max(400) })
    .strict()
    .parse(req.body);
  res.json(await requestPlan(t, u, request));
});

// A setup step is a partial update. Skipped fields and other brand settings
// are never copied back from an old client snapshot.
native.post("/setup", async (req, res) => {
  const { tenant: t, user: u } = res.locals;
  if (!billingOwner(u)) throw Error("Permission denied");
  const fields = ["name", "address", "footer", "taxId", "upi"] as const;
  const { field, value, action } = z
    .object({
      field: z.enum(fields),
      value: z.string().trim().min(1).max(180).optional(),
      action: z.enum(["save", "skip", "defer"]).default("save"),
    })
    .strict()
    .parse(req.body);
  if ((action === "save") !== !!value) throw Error("Choose Save, Skip or Set up later");
  if (field === "name" && value && value.length > 80) throw Error("Use up to 80 characters");
  if (field === "upi" && value && (value.length > 150 || !/^[a-zA-Z0-9._-]+@[a-zA-Z0-9.-]+$/.test(value)))
    throw Error("Check the merchant UPI ID");
  const setup = await transaction(null, async (q) => {
    const [staff] = await q.scoped(t.id).find("staff", { id: u.id }, {}, "native_setup");
    const progress = staff.native_setup || {};
    if (value) {
      const [tenant] = await q.find("tenants", { id: t.id });
      const saved = field === "taxId"
        ? checkTaxId(z.string().max(64).parse(value), tenant.brand.taxSystem, tenant.brand)
        : value;
      await q.change("tenants", { id: t.id }, {
        $set: { [field === "name" ? field : "brand." + field]: saved },
      });
      await audit(q, t.id, u.id, "native.setup", field);
    }
    if (action !== "defer") progress[field] = action;
    const index = fields.indexOf(field);
    progress.next = action === "defer" ? field :
      fields.slice(index + 1).find(k => progress[k] !== "save") || "";
    progress.deferred = action === "defer";
    await q.scoped(t.id).change("staff", { id: u.id }, { $set: { native_setup: progress } });
    return progress;
  });
  res.json({ ok: true, setup });
});

// Keep historical receipt lines out of the regularly synced offline workspace.
native.post("/report-history", async (req, res) => {
  const { tenant: t, user: u } = res.locals;
  if (!billingOwner(u) || !packagesFor(t, u).reports) throw Error("Permission denied");
  const { from, through, cursor } = z.object({
    from: z.string().date(), through: z.string().date(),
    cursor: z.object({
      at: z.string().datetime(), id: z.string().min(1).max(250),
    }).strict().optional(),
  }).strict().parse(req.body);
  const start = new Date(from + "T00:00:00+05:30");
  const end = new Date(Date.parse(through + "T00:00:00+05:30") + 86400000);
  if (+end <= +start || +end > +dayStart(-1) || +end - +start > 31 * 86400000)
    throw Error("Choose up to 31 days ending today or earlier");
  const at = cursor && new Date(cursor.at);
  if (at && (at < start || at >= end)) throw Error("Invalid report cursor");
  const rows = await transaction(t.id, q => q.sales({
    channel: { $in: salesChannels(t) },
    created_at: { $gte: start, $lt: end },
    ...(cursor && at ? { $or: [
      { created_at: { $lt: at } }, { created_at: at, id: { $gt: cursor.id } },
    ] } : {}),
  }, 51));
  const sales = rows.slice(0, 50), last = sales.at(-1);
  res.json({ tenant: t.id, actor: u.id, sales,
    next: rows.length > 50 ? { at: last.created_at, id: last.id } : null });
});

// Use the same credit-note allocation and classification as the web reports.
native.post("/hsn", async (req, res) => {
  const { tenant: t, user: u } = res.locals;
  if (!packagesFor(t, u).reports) throw Error("Permission denied");
  const { since } = z.object({ since: z.string().datetime() }).strict().parse(req.body);
  const from = new Date(since);
  if (+from < Date.now() - 32 * 86400000) throw Error("Choose a recent report period");
  const sales = await transaction(t.id, q => q.sales({
    channel: { $in: salesChannels(t) },
    created_at: { $gte: from },
  }));
  res.json(hsnReport(sales));
});

native.post("/quote", async (req, res) => {
  const { tenant: t, user: u } = res.locals;
  if (!packagesFor(t, u).retail) throw Error("Permission denied");
  const { items, coupon } = z
    .object({
      coupon: z.string().trim().max(40).default(""),
      items: z
        .array(
          z.object({
            product_id: z.string().max(250),
            qty: z.number().positive().max(100000),
          }),
        )
        .min(1)
        .max(300),
    })
    .parse(req.body);
  const products = await transaction(t.id, (q) =>
    q.find<Product>("products", {
      id: { $in: items.map((l) => l.product_id) },
      catalog_kind: "retail",
    }),
  );
  res.json(
    calculate(
      products,
      items,
      coupon,
      t.brand.couponCode ? { [t.brand.couponCode]: t.brand.couponPercent } : {},
    ),
  );
});

// Preview only. The existing returnItems operation checks the revision and
// recomputes the amount inside its stock, payment and credit-note transaction.
native.post("/return-quote", async (req,res)=>{
  const { user, tenant } = res.locals;
  if (!tenant.features.retail || !["owner","cashier"].includes(user.role))
    throw Error("Permission denied");
  const { id, items } = z.object({
    id: z.string().min(1).max(250),
    items: z.array(z.object({
      product_id:z.string().min(1).max(250),
      qty:z.number().positive().max(100000),
    })).min(1).max(300),
  }).strict().parse(req.body);
  const [sale] = await transaction(tenant.id,q=>q.sales({
    id, channel:"Retail POS",
    ...(user.role==="cashier" ? {cashier_id:user.id}:{}),
  }));
  if(!sale) throw Error("Sale unavailable for register refund");
  res.json({...quoteReturn(sale,items),revision:sale.credits?.length || 0});
});
