import { deliveryState, invoiceMessage, reservePdf } from "./dispatch";
import { billAmount, upiUri } from "../shared/model";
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
  discount: z.number().min(0).max(100).optional(),
  quantity: z.number().positive().max(10000),
  price: z.number().int().min(0).max(100000000),
  tax: z.number().min(0).max(100),
});
const document = z.object({
  title: small,
  coupon: z.string().trim().toUpperCase().max(32).optional(),
  couponPercent: z.number().optional(),
  merchantUpi: z.boolean().optional(),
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
        q
          .find(
            "bills",
            (res.locals.user.department || "all") === "all"
              ? {}
              : { department: res.locals.user.department || "all" },
            { updated_at: -1 },
            "id reference version document total updated_at paid_at",
          )
          .then((rows) =>
            rows.map((b) => ({
              ...b,
              token: billToken(res.locals.tenant.id, b.id),
            })),
          ),
      ),
    ),
  );
  r.post("/deliver", async (req, res) => {
    const { user, tenant: t } = res.locals;
    const { id, version, kind, to } = z
      .object({
        id: z.string().uuid(),
        version: z.number().int(),
        kind: z.enum(["WhatsApp", "Email"]),
        to: z.string().trim().max(250),
      })
      .parse(req.body);
    if (kind === "Email") z.string().email().parse(to);
    else
      z.string()
        .regex(/^[1-9]\d{6,14}$/)
        .parse(to);
    await transaction(t.id, async (q) => {
      const state = await deliveryState(q, t.id, kind);
      const [b] = await q.find("bills", {
        id,
        version,
        ...((user.department || "all") === "all"
          ? {}
          : { department: user.department }),
      });
      if (!b) throw Error("Reopen this invoice before sending");
      const saved = billAmount(
        b.document.items,
        b.document.couponPercent,
      ).discount;
      await q.insert("outbox", {
        tenant_id: t.id,
        id: await reservePdf(q, t.id, "bill/" + id + "/" + version, kind, to),
        kind,
        state,
        created_at: new Date(),
        payload: {
          to,
          bill: id,
          version,
          filename: b.reference + ".pdf",
          subject: t.name + " · Invoice " + b.reference,
          message: invoiceMessage(
            t.name,
            b.reference,
            b.total,
            saved,
            b.paid_at ? "Paid" : "Invoice",
          ),
        },
      });
      await audit(q, t.id, user.id, "bill.delivery", id);
    });
    res.json({ ok: true });
  });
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
    if (d.coupon && d.coupon !== tenant.brand.couponCode)
      throw Error("Unknown coupon code");
    d.couponPercent = d.coupon ? tenant.brand.couponPercent || 0 : 0;
    const { total } = billAmount(d.items, d.couponPercent);
    if (d.merchantUpi) {
      if (!tenant.brand.upi)
        throw Error("Set your merchant UPI ID in Settings");
      d.payment = total ? upiUri(tenant, total) : "";
    }
    if (total > 2147483647)
      throw Error("Bill total exceeds the supported limit");
    const row = await transaction(tenant.id, async (q) => {
      let bill;
      if (a.id) {
        [bill] = await q.change(
          "bills",
          {
            id: a.id,
            version: a.version,
            ...((user.department || "all") === "all"
              ? {}
              : { department: user.department || "all" }),
            paid_at: null,
            gateway_id: null,
          },
          {
            $set: { document: d, total: total, updated_at: new Date() },
            $inc: { version: 1 },
          },
        );
        if (!bill) throw Error("This bill changed. Reopen it before saving.");
      } else {
        const id = randomUUID(),
          ref = await invoiceNumber(q, tenant.id);
        [bill] = await q.insert("bills", {
          tenant_id: tenant.id,
          id: id,
          reference: ref,
          version: 1,
          document: d,
          total: total,
          department: user.department || "all",
        });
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
    res.json(await transaction(res.locals.tenant.id, (q) => q.listings())),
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
              /^\/media\/[0-9a-f-]{36}\.(png|webp|jpg)$/.test(v) ||
              /^https:\/\//.test(v) ||
              /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v),
            "Invalid event poster",
          ),
      })
      .parse(req.body);
    a.cover = await storePoster(a.cover, req.app.locals.media);
    await transaction(tenant.id, async (q) => {
      await q.publish(a);
      await audit(q, tenant.id, user.id, "listing.updated", a.id);
    });
    res.json({ ok: true });
  });
  r.get("/bookings", async (_req, res) =>
    res.json(await transaction(res.locals.tenant.id, (q) => q.bookingReport())),
  );
  return r;
}

export async function storePoster(
  cover: string,
  bucket?: {
    put: (key: string, data: Buffer, options: object) => Promise<unknown>;
  },
) {
  if (!cover.startsWith("data:")) return cover;
  const [header, body] = cover.split(",");
  const bytes = Buffer.from(body, "base64");
  const kind =
    bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a"
      ? "png"
      : bytes.subarray(0, 3).toString("hex") === "ffd8ff"
        ? "jpeg"
        : bytes.subarray(0, 4).toString() === "RIFF" &&
            bytes.subarray(8, 12).toString() === "WEBP"
          ? "webp"
          : null;
  if (
    !kind ||
    header !== "data:image/" + kind + ";base64" ||
    bytes.length > 665600 ||
    bytes.length < 16
  )
    throw Error("Select a valid PNG, JPEG or WebP under 650 KB");
  if (!bucket) return cover;
  const key = randomUUID() + "." + (kind === "jpeg" ? "jpg" : kind);
  await bucket.put(key, bytes, {
    httpMetadata: { contentType: "image/" + kind },
  });
  return "/media/" + key;
}
