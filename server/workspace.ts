import { googleAllowance } from "../shared/workspacePlans";
import {
  googleAccounts,
  googleSenders,
  type GoogleAccount,
} from "./googleAccounts";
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
    name: "mail_unavailable",
    description: "Pause this sender until its next quota check.",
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
        uncertain: { type: "boolean" },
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
  const tenant = res.locals.tenant;
  const [row] = await query.find(
    "integrations",
    { tenant_id: tenant.id },
    {},
    "workspace googleAccounts",
  );
  const accounts = googleAccounts(row, tenant).map((w) => ({
    id: w.id,
    label: w.label,
    active: w.active,
    mail: w.mail,
    book: w.book,
    synced: w.synced,
    folder: w.folder,
    counts: w.counts,
    lastFailure: w.lastFailure,
    pending: w.pending,
    pendingUntil: w.until,
    expires: w.expires,
    lastSeen: w.lastSeen,
    allowed: w.allowed,
    mailPausedUntil: w.mailPausedUntil,
  }));
  const limit = googleAllowance(tenant.plan, tenant.google_extras);
  res.json({
    // Old browser clients read the first connection at the top level.
    ...(accounts[0] ?? { active: false, pending: false }),
    accounts,
    limit,
    plan: tenant.plan,
    extras: tenant.plan === "Growth" ? tenant.google_extras || 0 : 0,
  });
});
workspace.post("/", async (req, res) => {
  const { user: u, tenant: t } = res.locals;
  const { password, action, mail, label, accountId } = z
    .object({
      password: z.string().max(128),
      action: z.enum(["connect", "disconnect"]),
      mail: z.boolean().default(false),
      label: z.string().trim().min(1).max(80).optional(),
      accountId: z.union([z.literal("original"), z.string().uuid()]).optional(),
    })
    .parse(req.body);
  if (await limited("workspace/" + t.id, 20))
    throw Error("Please wait 15 minutes");
  const [row] = await query.find("staff", { tenant_id: t.id, id: u.id });
  if (!row || !(await checkPassword(password, row.password)))
    throw Error("Check your password");
  const key = secret(),
    id = randomUUID();
  await transaction(null, async (root) => {
    const q = root.scoped(t.id);
    // Serialize simultaneous reservations, including the first integration,
    // with plan changes. A pending one-use code occupies a slot for 15 minutes.
    const [tenant] = await root.change(
      "tenants",
      { id: t.id },
      { $inc: { googleRevision: 1 } },
    );
    const [current] = await q.find(
      "integrations",
      {},
      {},
      "workspace googleAccounts",
    );
    const accounts = googleAccounts(current, tenant);
    const limit = googleAllowance(tenant.plan, tenant.google_extras);
    const connections = (current?.googleAccounts || []).filter((a: any) =>
      accounts.some((w) => w.id === a.id),
    );
    if (action === "connect") {
      if (limit !== null && accounts.length >= limit)
        throw Error("Your plan has no available Google account slots.");
      const display = label || "Google account " + (accounts.length + 1);
      if (accounts.some((w) => w.label.toLowerCase() === display.toLowerCase()))
        throw Error("Choose a different account label.");
      connections.push({
        id,
        label: display,
        setup: digest(key),
        until: new Date(Date.now() + 15 * 60000),
        mail,
        owner: u.id,
        active: false,
      });
      await q.change(
        "integrations",
        {},
        { $set: { googleAccounts: connections } },
        true,
      );
      await audit(q, t.id, u.id, "workspace.connect", id);
    } else {
      const target = accountId
        ? accounts.find((w) => w.id === accountId)
        : accounts.length === 1
          ? accounts[0]
          : undefined;
      if (!target) throw Error("Select the account to disconnect.");
      const [remaining] = await q.change(
        "integrations",
        {},
        {
          $set: {
            googleAccounts: connections.filter((a: any) => a.id !== target.id),
            ...(target.path === "workspace"
              ? { workspace: { active: false } }
              : {}),
          },
        },
      );
      if (target.active && target.mail)
        await q.revokeGoogleJobs(
          target.id,
          !googleSenders(remaining, tenant).length,
        );
      await audit(q, t.id, u.id, "workspace.disconnect", target.id);
    }
  });
  res.json(action === "connect" ? { key, id } : { ok: true });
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
async function runTool(name: string, args: any, t: any, w: GoogleAccount) {
  const tenant_id = t.id,
    path = w.path;
  if (name === "read_sheet") return sheet(t, args);
  if (name === "sync_failed") {
    await query.change(
      "integrations",
      { tenant_id, [path + ".hash"]: w.hash },
      { $set: { [path + ".lastFailure"]: new Date() } },
    );
    return { ok: true };
  }
  if (name === "sync_complete") {
    const book = z
      .string()
      .regex(/^[a-zA-Z0-9_-]{10,120}$/)
      .parse(args.book);
    if (w.book && w.book !== book) throw Error("Check your workbook");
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
        [path + ".hash"]: w.hash,
        $or: [
          { [path + ".book"]: book },
          { [path + ".book"]: { $exists: false } },
        ],
      },
      {
        $set: {
          [path + ".book"]: book,
          [path + ".synced"]: new Date(),
          ...(folder ? { [path + ".folder"]: folder } : {}),
          ...(counts ? { [path + ".counts"]: counts } : {}),
        },
        $unset: { [path + ".lastFailure"]: "" },
      },
    );
    if (!updated) throw Error("Check your workbook");
    return { ok: true };
  }
  if (!w.mail) throw Error("Mail is disabled");
  if (name === "mail_unavailable") {
    await query.change(
      "integrations",
      { tenant_id, [path + ".hash"]: w.hash },
      {
        $set: { [path + ".mailPausedUntil"]: new Date(Date.now() + 7 * 60000) },
      },
    );
    return { ok: true };
  }
  if (name === "claim_email") {
    const lease = randomUUID();
    // A lost acknowledgement is never auto-sent again. A human reviews failures.
    await database()
      .collection("outbox")
      .updateMany(
        { tenant_id, state: "leased", leaseUntil: { $lt: new Date() } },
        {
          $set: {
            state: "failed",
            problem: "Delivery unconfirmed. Check the sender before retrying.",
          },
        },
      );
    const [row] = await transaction(tenant_id, async (q) => {
      const tenant = await q.googleSubscription();
      if (!tenant) return [];
      const [current] = await q.find(
        "integrations",
        {},
        {},
        "workspace googleAccounts",
      );
      const senders = googleSenders(current, tenant);
      const position = senders.findIndex((v) => v.hash === w.hash);
      if (position < 0) return [];
      const sender = senders[position];
      const now = new Date(),
        stale = new Date(+now - 7 * 60000);
      // A positive poll means MailApp has quota again. Older scripts simply
      // stop polling at zero, so a waiting message also has a fallback deadline.
      const [active] = await q.change(
        "integrations",
        { [sender.path + ".hash"]: w.hash },
        {
          $set: { [sender.path + ".lastMailPoll"]: now },
          $unset: { [sender.path + ".mailPausedUntil"]: "" },
        },
      );
      if (!active) return [];
      const preferred = senders
        .slice(0, position)
        .filter(
          (s) =>
            !(s.mailPausedUntil && s.mailPausedUntil > now) &&
            (!s.lastSeen || s.lastSeen >= stale),
        )
        .map((s) => s.id);
      return q.change(
        "outbox",
        {
          kind: "Email",
          state: "google",
          googleTried: { $ne: sender.id },
          ...(preferred.length
            ? {
                $or: [
                  { googleTried: { $all: preferred } },
                  { updated_at: { $lte: stale } },
                  { updated_at: null, created_at: { $lte: stale } },
                ],
              }
            : {}),
        },
        {
          $set: {
            state: "leased",
            lease,
            googleSender: sender.id,
            leaseUntil: new Date(+now + 600000),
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
    const { job, lease, ok, uncertain } = z
      .object({
        job: z.string().uuid(),
        lease: z.string().uuid(),
        ok: z.boolean(),
        uncertain: z.boolean().default(false),
      })
      .parse(args);
    await transaction(tenant_id, async (q) => {
      const filter = {
        id: job,
        kind: "Email",
        state: "leased",
        lease,
        googleSender: w.id === "original" ? { $in: ["original", null] } : w.id,
      };
      const [row] = await q.find("outbox", filter, {}, "googleTried");
      if (!row) throw Error("Invalid delivery lease");
      let update: Record<string, unknown> = {
        state: "sent",
        sent_at: new Date(),
      };
      if (!ok) {
        const tried = [...(row.googleTried || []), w.id];
        const tenant = await q.googleSubscription();
        const [current] = await q.find(
          "integrations",
          {},
          {},
          "workspace googleAccounts",
        );
        const senders = tenant ? googleSenders(current, tenant) : [];
        const next = !uncertain && senders.some((a) => !tried.includes(a.id));
        update = {
          state: next ? "google" : "failed",
          googleTried: tried,
          updated_at: new Date(),
          problem: uncertain
            ? "Delivery unconfirmed. Check the sender before retrying."
            : next
              ? "Waiting for another Google sender."
              : "Google send failed. Check your accounts before retrying.",
        };
        if (!uncertain)
          await q.change(
            "integrations",
            { [path + ".hash"]: w.hash },
            {
              $set: {
                [path + ".mailPausedUntil"]: new Date(Date.now() + 7 * 60000),
              },
            },
          );
      }
      const [changed] = await q.change("outbox", filter, {
        $set: update,
        $unset: {
          lease: "",
          leaseUntil: "",
          ...(ok ? { problem: "", googleTried: "" } : {}),
        },
      });
      if (!changed) throw Error("Invalid delivery lease");
    });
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
  const pairing = method === "lenlu/pair";
  if (pairing && (await limited("mcp-pair/" + ip(req), 60)))
    return res.sendStatus(429);
  const field = pairing ? "setup" : "hash";
  const [r] = await query.find(
    "integrations",
    {
      $or: [
        { ["workspace." + field]: hash },
        { ["googleAccounts." + field]: hash },
      ],
    },
    {},
    "tenant_id workspace googleAccounts",
  );
  if (!r) return res.sendStatus(401);
  const t = await company(r.tenant_id);
  const w = googleAccounts(r, t).find(
    (a) => a[field] === hash && (pairing ? a.pending : a.active),
  );
  if (!w) return res.sendStatus(401);
  // Return 403 so a plan downgrade pauses a script without erasing its token.
  if (!w.allowed) return res.sendStatus(403);
  const path = w.path;
  const [owner] = await query.find(
    "staff",
    { tenant_id: t.id, id: w.owner, role: "owner" },
    {},
    "department event_id",
  );
  if (!owner || owner.event_id || (owner.department || "all") !== "all")
    return res.sendStatus(403);
  if (pairing) {
    const token = secret();
    const [paired] = await query.change(
      "integrations",
      {
        tenant_id: t.id,
        [path + ".setup"]: hash,
        [path + ".until"]: { $gt: new Date() },
      },
      {
        $set: {
          [path + ".hash"]: digest(token),
          [path + ".active"]: true,
          [path + ".connectedAt"]: new Date(),
          [path + ".expires"]: new Date(Date.now() + 365 * 86400000),
          ...(path === "workspace" ? { "workspace.id": randomUUID() } : {}),
        },
        $unset: { [path + ".setup"]: "", [path + ".until"]: "" },
      },
    );
    if (!paired) return res.sendStatus(401);
    return result({ token });
  }
  if (method === "initialize") {
    await query.change(
      "integrations",
      { tenant_id: t.id, [path + ".hash"]: hash },
      { $set: { [path + ".lastSeen"]: new Date() } },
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
      tools: tools.filter(
        (x) =>
          w.mail ||
          (!x.name.includes("email") && x.name !== "mail_unavailable"),
      ),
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
