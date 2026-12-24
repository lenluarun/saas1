import { ObjectId } from "mongodb";
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { randomBytes, randomUUID } from "node:crypto";
import { audit, database, query, transaction } from "./db";
import { checkPassword, digest } from "./crypto";
import { ip, limited } from "./security";
import { fileFor, brandedEmail } from "./integrations";

// Each dataset is an allowlist. Never export payment credentials, login data,
// invitation tokens, usable QR codes, or private receipt URLs to spreadsheets.
const datasets: Record<string, [string, string, string?]> = {
  Events: [
    "events",
    "id name venue starts_at ends_at tiers questions deleted_at",
    "events",
  ],
  Listings: [
    "event_listings",
    "event_id category description published",
    "events",
  ],
  Tickets: [
    "tickets",
    "id event_id bookingId issued_at issued_by buyerName holder recipient tier payment admit answers gate scanner_id scanner used_at reported_at",
    "events",
  ],
  Admissions: [
    "tickets",
    "id event_id holder tier admit gate scanner_id scanner used_at reported_at",
    "events",
  ],
  Bookings: [
    "bookings",
    "id event_id quantity tier unit_price currency state provider buyer.name buyer.company buyer.email created_at invoice_id",
    "events",
  ],
  Products: [
    "products",
    "id sku barcode name category hsn regular price tax unit image promo catalog_kind",
    "retail",
  ],
  Inventory: [
    "products",
    "id sku name stock reorder batch expiry unit catalog_kind",
    "retail",
  ],
  Batches: ["lots", "id product_id batch expiry quantity", "retail"],
  Movements: [
    "stock_movements",
    "id product_id lot_id batch quantity source created_at restoredUnits",
    "retail",
  ],
  Invoices: [
    "sales",
    "id reference created_at channel status customer_id customer cashier cashier_id subtotal discount coupon tax total points details refundTotal credits debits replacementFor",
  ],
  Items: [
    "sale_lines",
    "sale_id product_id name category hsn scheme regular price qty discount coupon_discount tax tax_amount total unit",
  ],
  Payments: ["payments", "sale_id method amount ref"],
  Bills: [
    "bills",
    "id reference version updated_at paid_at total document.date document.due document.customer document.address document.items document.coupon document.couponPercent",
  ],
  Customers: ["customers", "id name phone email points wallet", "retail"],
  Orders: [
    "orders",
    "id reference customer status tracking address items packed created_at",
    "commerce",
  ],
  Returns: ["returns", "sale_id state created_at"],
  Staff: ["staff", "id name role department event_id last_seen"],
  Deliveries: [
    "outbox",
    "id created_at sent_at state kind attempts payload.ticket payload.event payload.bill payload.to",
  ],
  Activity: ["audit", "id actor action subject created_at"],
};
const secret = () => randomBytes(32).toString("hex");
const tools = [
  {
    name: "read_sheet",
    description:
      "Read one page of a business dataset. Money uses paise and tax rates use basis points.",
    inputSchema: {
      type: "object",
      properties: {
        sheet: { type: "string", enum: Object.keys(datasets) },
        cursor: { type: "string" },
      },
      required: ["sheet"],
    },
  },
  {
    name: "claim_email",
    description: "Claim a confirmed attachment for this account only.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "finish_email",
    description: "Acknowledge one leased message.",
    inputSchema: {
      type: "object",
      properties: {
        job: { type: "string" },
        lease: { type: "string" },
        ok: { type: "boolean" },
      },
      required: ["job", "lease", "ok"],
    },
  },
  {
    name: "sync_complete",
    description: "Record a successful Sheets snapshot.",
    inputSchema: {
      type: "object",
      properties: {
        book: { type: "string" },
        folder: { type: "string" },
        counts: {
          type: "object",
          additionalProperties: { type: "integer", minimum: 0 },
        },
      },
      required: ["book"],
    },
  },
  {
    name: "sync_failed",
    description: "Report that the scheduled script could not finish.",
    inputSchema: { type: "object", properties: {} },
  },
];
export const workspace = Router();
workspace.use((_req, res, next) => {
  const { user, tenant } = res.locals;
  if (
    user.role !== "owner" ||
    user.support ||
    user.event_id ||
    (user.department || "all") !== "all" ||
    !tenant.id
  )
    throw Error("Permission denied");
  next();
});
workspace.get("/", async (_req, res) => {
  const [r] = await query.find(
    "integrations",
    { tenant_id: res.locals.tenant.id },
    {},
    "workspace",
  );
  const w = r?.workspace;
  res.json({
    active: !!w?.active && w.expires > new Date(),
    mail: w?.mail,
    book: w?.book,
    synced: w?.synced,
    folder: w?.folder,
    counts: w?.counts,
    lastFailure: w?.lastFailure,
    pendingUntil: w?.setup ? w.until : undefined,
    expires: w?.expires,
    lastSeen: w?.lastSeen,
    pending: !!w?.setup && w.until > new Date(),
  });
});
workspace.post("/", async (req, res) => {
  const { user: u, tenant: t } = res.locals;
  const { password, action, mail } = z
    .object({
      password: z.string().max(128),
      action: z.enum(["connect", "disconnect"]),
      mail: z.boolean().default(false),
    })
    .parse(req.body);
  if (await limited("workspace/" + t.id, 10))
    throw Error("Please wait 15 minutes");
  const [row] = await query.find("staff", { tenant_id: t.id, id: u.id });
  if (!row || !(await checkPassword(password, row.password)))
    throw Error("Check your password");
  const key = secret(),
    connecting = action === "connect";
  await transaction(t.id, async (q) => {
    await q.change(
      "integrations",
      {},
      {
        $set: {
          workspace: connecting
            ? {
                setup: digest(key),
                until: new Date(Date.now() + 15 * 60000),
                mail,
                owner: u.id,
                active: false,
              }
            : { active: false },
        },
      },
      true,
    );
    await q.revokeGoogleJobs();
    await audit(q, t.id, u.id, "workspace." + action, t.id);
  });
  res.json(connecting ? { key } : { ok: true });
});
function cell(value: any) {
  if (value == null) return "";
  if (typeof value === "number" || typeof value === "boolean") return value;
  const text =
    value instanceof Date
      ? value.toISOString()
      : typeof value === "object"
        ? JSON.stringify(value)
        : String(value);
  return /^[\s\u0000-\u001f]*[=+@-]/.test(text) ? "'" + text : text;
}
async function sheet(tenant: any, args: any) {
  const { sheet, cursor } = z
    .object({
      sheet: z.string(),
      cursor: z
        .string()
        .regex(/^[a-f0-9]{24}$/)
        .optional(),
    })
    .parse(args);
  if (!Object.hasOwn(datasets, sheet)) throw Error("Unknown sheet");
  const [table, cols, feature] = datasets[sheet],
    fields = cols.split(" ");
  if (feature && !tenant.features[feature]) return { fields, rows: [] };

  const where: any = { tenant_id: tenant.id };
  if (cursor) where._id = { $gt: new ObjectId(cursor) };
  if (sheet === "Admissions") where.used_at = { $ne: null };
  const page = await database()
    .collection(table)
    .find(where, { projection: Object.fromEntries(fields.map((k) => [k, 1])) })
    .sort({ _id: 1 })
    .limit(151)
    .toArray();
  const next = page.length > 150 ? page[149]._id.toString() : undefined;
  return {
    fields,
    next,
    rows: page
      .slice(0, 150)
      .map((row) =>
        fields.map((k) =>
          cell(k.split(".").reduce((val: any, key) => val?.[key], row)),
        ),
      ),
  };
}
async function company(id: string) {
  const [t] = await query.find("tenants", { id, status: "active" });
  if (!t || (t.expires && t.expires <= new Date()))
    throw Error("Business unavailable");
  const [plan] = await query.find("plans", { name: t.plan });
  if (t.parent_id) {
    const [parent] = await query.find("tenants", {
      id: t.parent_id,
      status: "active",
    });
    if (!parent || (parent.expires && parent.expires <= new Date()))
      throw Error("Business unavailable");
    const [p] = await query.find("plans", { name: parent.plan });
    for (const k of Object.keys(t.features))
      t.features[k] =
        t.features[k] && parent.features[k] && p?.features?.[k] !== false;
  }
  for (const k of Object.keys(t.features))
    t.features[k] = t.features[k] && plan?.features?.[k] !== false;
  return t;
}
async function runTool(name: string, args: any, t: any, w: any) {
  const tenant_id = t.id;
  if (name === "read_sheet") return sheet(t, args);
  if (name === "sync_failed") {
    await query.change(
      "integrations",
      { tenant_id, "workspace.hash": w.hash },
      { $set: { "workspace.lastFailure": new Date() } },
    );
    return { ok: true };
  }
  if (name === "sync_complete") {
    const book = z
      .string()
      .regex(/^[a-zA-Z0-9_-]{10,120}$/)
      .parse(args.book);
    const folder = z
      .string()
      .regex(/^[a-zA-Z0-9_-]{10,120}$/)
      .optional()
      .parse(args.folder);
    const counts = z
      .object(
        Object.fromEntries(
          Object.keys(datasets).map((k) => [
            k,
            z.number().int().min(0).max(10000000),
          ]),
        ),
      )
      .strict()
      .optional()
      .parse(args.counts);
    const [updated] = await query.change(
      "integrations",
      {
        tenant_id,
        "workspace.hash": w.hash,
        $or: [{ "workspace.book": book }, { "workspace.book": null }],
      },
      {
        $set: {
          "workspace.book": book,
          "workspace.synced": new Date(),
          ...(folder ? { "workspace.folder": folder } : {}),
          ...(counts ? { "workspace.counts": counts } : {}),
        },
        $unset: { "workspace.lastFailure": "" },
      },
    );
    if (!updated) throw Error("Check your workbook");
    return { ok: true };
  }
  if (!w.mail) throw Error("Mail is disabled");
  if (name === "claim_email") {
    const lease = randomUUID();
    // A lost acknowledgement is never auto-sent again. A human reviews failures.
    await database()
      .collection("outbox")
      .updateMany(
        { tenant_id, state: "leased", leaseUntil: { $lt: new Date() } },
        { $set: { state: "failed" } },
      );
    const [row] = await transaction(tenant_id, async (q) => {
      // Recheck the connection in the lease transaction. An old request
      // cannot claim work submitted after its credential was rotated.
      const [active] = await q.find(
        "integrations",
        {
          "workspace.hash": w.hash,
          "workspace.active": true,
          "workspace.mail": true,
          "workspace.expires": { $gt: new Date() },
        },
        {},
        "tenant_id",
      );
      if (!active) return [];
      return q.change(
        "outbox",
        { kind: "Email", state: "google" },
        {
          $set: {
            state: "leased",
            lease,
            leaseUntil: new Date(Date.now() + 600000),
          },
        },
      );
    });
    if (!row) return null;
    try {
      const file = await fileFor(row);
      if (!file) throw Error("Missing attachment");
      const p = row.payload;
      return {
        job: row.id,
        lease,
        to: p.to,
        subject: p.subject,
        text: p.message,
        html: await brandedEmail(row),
        filename: p.filename,
        bytes: file.toString("base64"),
      };
    } catch {
      await query.change(
        "outbox",
        { tenant_id, id: row.id, lease },
        { $set: { state: "failed" } },
      );
      throw Error("Attachment unavailable");
    }
  }
  if (name === "finish_email") {
    const { job, lease, ok } = z
      .object({
        job: z.string().uuid(),
        lease: z.string().uuid(),
        ok: z.boolean(),
      })
      .parse(args);
    const changed = await query.change(
      "outbox",
      { tenant_id, id: job, state: "leased", lease },
      {
        $set: ok ? { state: "sent", sent_at: new Date() } : { state: "failed" },
        $unset: { lease: "", leaseUntil: "" },
      },
    );
    if (!changed.length) throw Error("Invalid delivery lease");
    return { ok: true };
  }
  throw Error("Unknown tool");
}
// Stateless MCP Streamable HTTP. The setup code can only be exchanged once.
export async function mcp(req: Request, res: Response) {
  const key = req.get("authorization")?.match(/^Bearer ([0-9a-f]{64})$/)?.[1];
  if (!key) return res.sendStatus(401);
  const hash = digest(key);
  const { id, method, params, jsonrpc } = req.body || {};
  if (jsonrpc !== "2.0") return res.sendStatus(400);
  const result = (value: unknown) =>
    res.json({ jsonrpc: "2.0", id, result: value });
  if (method === "lenlu/pair") {
    if (await limited("mcp-pair/" + ip(req), 60)) return res.sendStatus(429);
    const token = secret();
    const [row] = await query.change(
      "integrations",
      { "workspace.setup": hash, "workspace.until": { $gt: new Date() } },
      {
        $set: {
          "workspace.hash": digest(token),
          "workspace.active": true,
          "workspace.expires": new Date(Date.now() + 365 * 86400000),
        },
        $unset: { "workspace.setup": "", "workspace.until": "" },
      },
    );
    if (!row) return res.sendStatus(401);
    return result({ token });
  }
  const [r] = await query.find(
    "integrations",
    {
      "workspace.hash": hash,
      "workspace.active": true,
      "workspace.expires": { $gt: new Date() },
    },
    {},
    "tenant_id workspace",
  );
  if (!r) return res.sendStatus(401);
  const t = await company(r.tenant_id),
    w = r.workspace;
  const [owner] = await query.find(
    "staff",
    { tenant_id: t.id, id: w.owner, role: "owner" },
    {},
    "department event_id",
  );
  if (!owner || owner.event_id || (owner.department || "all") !== "all")
    return res.sendStatus(403);
  if (method === "initialize") {
    await query.change(
      "integrations",
      { tenant_id: t.id, "workspace.hash": hash },
      { $set: { "workspace.lastSeen": new Date() } },
    );
    return result({
      protocolVersion: "2025-06-18",
      capabilities: { tools: {} },
      serverInfo: { name: "Lenlu BM", version: "1.0.0" },
    });
  }
  if (method === "notifications/initialized") return res.status(202).end();
  if (method === "ping") return result({});
  if (method === "tools/list")
    return result({
      tools: tools.filter((x) => w.mail || !x.name.includes("email")),
    });
  if (method !== "tools/call")
    return res.json({
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: "Unknown method" },
    });
  try {
    const data = await runTool(params.name, params.arguments || {}, t, w);
    return result({ content: [{ type: "text", text: JSON.stringify(data) }] });
  } catch {
    return result({
      isError: true,
      content: [
        {
          type: "text",
          text: "Tool unavailable. Check permissions, delivery status and arguments.",
        },
      ],
    });
  }
}
