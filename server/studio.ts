import { billToken } from "./digital";
import express from "express";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { transaction, audit } from "./db";
import { allow } from "./operations";
import { invoiceNumber } from "./invoices";
const small = z.string().trim().min(1).max(160);
const item = z.object({
  label: small,
  quantity: z.number().positive().max(10000),
  price: z.number().int().min(0).max(100000000),
  tax: z.number().min(0).max(100),
});
const document = z.object({
  title: small,
  customer: small,
  address: z.string().max(500),
  date: z.string().date(),
  due: z.string().date(),
  currency: z.enum(["INR"]),
  template: z.enum(["Grid", "Ledger", "Minimal"]),
  items: z.array(item).min(1).max(80),
  notes: z.string().max(900),
  payment: z
    .string()
    .max(1200)
    .refine((v) => {
      if (!v) return true;
      try {
        const u = new URL(v);
        return (
          (u.protocol === "https:" && !u.username && !u.password) ||
          (u.protocol === "upi:" &&
            u.hostname === "pay" &&
            !!u.searchParams.get("pa"))
        );
      } catch {
        return false;
      }
    }, "Use an HTTPS payment link or a UPI pay URI"),
});
export function studioRoutes() {
  const r = express.Router();
  r.use((_req, res, next) => {
    allow(res.locals.user, ["owner", "manager"]);
    next();
  });
  r.get("/bills", async (_req, res) =>
    res.json(
      await transaction(res.locals.tenant.id, (q) =>
        q(
          "select id,reference,version,document,total,updated_at,paid_at from bills where $1='all' or department=$1 order by updated_at desc",
          [res.locals.user.department || "all"],
        ).then((rows) =>
          rows.map((b) => ({
            ...b,
            token: billToken(res.locals.tenant.id, b.id),
          })),
        ),
      ),
    ),
  );
  r.post("/bills", async (req, res) => {
    const { user, tenant } = res.locals,
      a = z
        .object({
          id: z.string().uuid().optional(),
          version: z.number().int().nonnegative(),
          document,
        })
        .parse(req.body),
      d = a.document;
    if (d.due < d.date)
      throw Error("Due date must be on or after the bill date");
    const total = d.items.reduce((sum, l) => {
      const net = Math.round(l.price * l.quantity);
      return sum + net + Math.round((net * l.tax) / 100);
    }, 0);
    if (total > 2147483647)
      throw Error("Bill total exceeds the supported limit");
    const row = await transaction(tenant.id, async (q) => {
      let bill;
      if (a.id) {
        [bill] = await q(
          "update bills set document=$2,total=$3,version=version+1,updated_at=now() where id=$1 and version=$4 and ($5='all' or department=$5) and paid_at is null and gateway_id is null returning *",
          [a.id, JSON.stringify(d), total, a.version, user.department || "all"],
        );
        if (!bill) throw Error("This bill changed. Reopen it before saving.");
      } else {
        const id = randomUUID(),
          ref = await invoiceNumber(q, tenant.id);
        [bill] = await q(
          "insert into bills(tenant_id,id,reference,version,document,total,department) values($1,$2,$3,1,$4,$5,$6) returning *",
          [
            tenant.id,
            id,
            ref,
            JSON.stringify(d),
            total,
            user.department || "all",
          ],
        );
      }
      await audit(
        q,
        tenant.id,
        user.id,
        a.id ? "bill.edited" : "bill.created",
        bill.id,
      );
      return bill;
    });
    res.json({ ...row, token: billToken(tenant.id, row.id) });
  });
  r.use(["/listings", "/bookings"], (_req, res, next) => {
    if (!res.locals.tenant.features.events)
      return res.status(403).json({ error: "Ticketing is unavailable" });
    next();
  });
  r.get("/listings", async (_req, res) =>
    res.json(
      await transaction(res.locals.tenant.id, (q) =>
        q(
          "select e.id,e.name,e.venue,l.category,l.description,l.cover,coalesce(l.published,false) published from events e left join event_listings l on (e.tenant_id,e.id)=(l.tenant_id,l.event_id) order by e.starts_at",
        ),
      ),
    ),
  );
  r.post("/listings", async (req, res) => {
    const { user, tenant } = res.locals;
    if (!tenant.features.events) throw Error("Ticketing is unavailable");
    const a = z
      .object({
        id: z.string().max(150),
        published: z.boolean(),
        category: small,
        description: z.string().max(900),
        cover: z
          .string()
          .max(950000)
          .refine(
            (v) =>
              ["hall", "market", "design", "music"].includes(v) ||
              /^https:\/\//.test(v) ||
              /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v),
            "Invalid event poster",
          ),
      })
      .parse(req.body);
    await transaction(tenant.id, async (q) => {
      await q(
        "insert into event_listings(tenant_id,event_id,published,category,description,cover) values($1,$2,$3,$4,$5,$6) on conflict(tenant_id,event_id) do update set published=excluded.published,category=excluded.category,description=excluded.description,cover=excluded.cover",
        [tenant.id, a.id, a.published, a.category, a.description, a.cover],
      );
      await audit(q, tenant.id, user.id, "listing.updated", a.id);
    });
    res.json({ ok: true });
  });
  r.get("/bookings", async (_req, res) =>
    res.json(
      await transaction(res.locals.tenant.id, (q) =>
        q(
          "select b.id,b.buyer->>'name' buyer,b.buyer->>'company' company,e.name,b.quantity,b.tier,b.state,b.quantity*b.unit_price total,b.currency,b.created_at from bookings b join events e on (b.tenant_id,b.event_id)=(e.tenant_id,e.id) order by b.created_at desc limit 200",
        ),
      ),
    ),
  );
  return r;
}
