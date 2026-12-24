import { deliveryState, invoiceMessage, reservePdf } from "./dispatch";
import { billAmount, upiUri } from "../shared/model";
import { billToken } from "./digital";
import express from "express";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { transaction, audit } from "./db";
import { allow, perform, tiers } from "./operations";
import { checkPassword } from "./crypto";
import { limited } from "./security";
import { query } from "./db";
import { settleBooking, reconcileBooking } from "./bookings";
import { notify, notifyProgramme } from "./live";
import { eventSlug } from "./db";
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
  r.use(eventOffice());
  return r;
}

export function eventOffice() {
  const r = express.Router();
  r.use((_req, res, next) => {
    if (
      !res.locals.platformActor &&
      (!res.locals.tenant.features.events || res.locals.user.event_id)
    )
      return res.status(403).json({ error: "Ticketing is unavailable" });
    next();
  });
  r.get("/listings", async (_req, res) =>
    res.json(
      await transaction(res.locals.tenant.id, (q) =>
        q.listings(Boolean(res.locals.platformActor)),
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
        description: z.string().max(2400),
        slug: z
          .string()
          .trim()
          .toLowerCase()
          .min(3)
          .max(60)
          .regex(
            /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
            "Use letters, digits and single hyphens",
          )
          .optional(),
        banner: z
          .string()
          .max(950000)
          .regex(
            /^$|^\/media\/[0-9a-f-]{36}\.(png|webp|jpg)$|^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/,
          )
          .optional(),
        details: z
          .object({
            name: small,
            venue: small,
            tiers,
            starts_at: z.string().datetime(),
            ends_at: z.string().datetime(),
          })
          .optional(),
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
    if (a.banner) a.banner = await storePoster(a.banner, req.app.locals.media);
    await transaction(tenant.id, async (q) => {
      const { details, ...listing } = a;
      if (details) {
        const [current] = await q.lockEvent(a.id);
        if (!current) throw Error("Event unavailable");
        const start = new Date(details.starts_at),
          end = new Date(details.ends_at);
        if (
          start >= end ||
          new Set(details.tiers.map((t) => t.name.toLowerCase())).size !==
            details.tiers.length ||
          details.tiers.some((t) => t.group > t.capacity)
        )
          throw Error("Check event dates, pass names and group sizes");
        const [snapshot] = await q.listings(false, a.id);
        for (const old of snapshot.tiers) {
          if (!old.sold && !old.held) continue;
          const updated = details.tiers.find((t) => t.name === old.name);
          if (
            !updated ||
            updated.group !== old.group ||
            updated.capacity < old.sold + old.held
          )
            throw Error(
              "Keep issued and reserved places and their original pass type",
            );
          if (
            +end !== +new Date(current.ends_at) ||
            +start !== +new Date(current.starts_at)
          )
            throw Error("Dates are locked after a pass is issued or reserved");
        }
        if (
          !listing.slug &&
          !(await q.find("event_listings", { event_id: a.id }, {}, "slug"))[0]
            ?.slug
        )
          listing.slug = eventSlug(tenant.id, a.id, current.name);
        await q.change(
          "events",
          { id: a.id },
          { $set: { ...details, starts_at: start, ends_at: end } },
        );
      }
      await q.publish(listing);
      await audit(q, tenant.id, user.id, "listing.updated", a.id);
    });
    notifyProgramme(true);
    void notify(tenant.id);
    res.json({ ok: true });
  });
  r.get("/upi", async (_req, res) => {
    const { tenant, user } = res.locals;
    if (user.role !== "owner" || (user.department || "all") !== "all")
      throw Error("Permission denied");
    res.json(tenant.event_upi || { enabled: false, vpa: "" });
  });
  r.post("/upi", async (req, res) => {
    const { user, tenant, platformActor } = res.locals;
    const actor = platformActor || user;
    if (
      actor.role !== "owner" ||
      (actor.department || "all") !== "all" ||
      actor.support
    )
      throw Error("Permission denied");
    const { enabled, vpa, password } = z
      .object({
        enabled: z.boolean(),
        vpa: z
          .string()
          .trim()
          .toLowerCase()
          .max(150)
          .regex(/^$|^[a-z0-9._-]{2,}@[a-z0-9.-]{2,}$/),
        password: z.string().max(128),
      })
      .parse(req.body);
    if (enabled && !vpa) throw Error("Enter the organizer’s UPI ID");
    if (await limited("upi-settings/" + actor.tenant_id + "/" + actor.id, 8))
      throw Error("Try again later");
    const [staff] = await query.find("staff", {
      tenant_id: actor.tenant_id,
      id: actor.id,
    });
    if (!staff || !(await checkPassword(password, staff.password)))
      throw Error("Check your password");
    await transaction(null, async (q) => {
      await q.change(
        "tenants",
        { id: tenant.id },
        { $set: { event_upi: { enabled, vpa } } },
      );
      await audit(
        q,
        tenant.id,
        user.id,
        "event.upi.settings",
        enabled ? "enabled" : "disabled",
      );
    });
    res.json({ ok: true });
  });
  r.post("/review", async (req, res) => {
    const { user, tenant } = res.locals;
    if (
      user.role !== "owner" ||
      (user.department || "all") !== "all" ||
      user.support
    )
      throw Error("Permission denied");
    const { id, decision, amount, reference, note } = z
      .object({
        id: z.string().uuid(),
        decision: z.enum(["approve", "reject", "check"]),
        amount: z.number().int().optional(),
        reference: z.string().optional(),
        note: z.string().trim().max(200).default(""),
      })
      .parse(req.body);
    if (decision === "check") {
      const [b] = await query.find("bookings", {
        tenant_id: tenant.id,
        id,
        provider: "stripe",
        state: "reserved",
      });
      if (!b) throw Error("Checkout unavailable");
      await reconcileBooking(b);
    } else
      await transaction(tenant.id, async (q) => {
        const [b] = await q.find("bookings", { id, provider: "upi" });
        if (!b || !b.upi_ref || b.upi_ref !== reference)
          throw Error("Check the submitted UPI reference");
        if (b.state === (decision === "approve" ? "paid" : "rejected")) return;
        if (b.state !== "reserved")
          throw Error("This payment has already been reviewed");
        if (decision === "reject" && !note)
          throw Error("Provide a reason for the buyer");
        if (decision === "approve" && amount !== b.quantity * b.unit_price)
          throw Error("Check the credited amount");
        await q.change(
          "bookings",
          { id },
          {
            $set: {
              reviewed_by: user.id,
              checked_at: new Date(),
              review_note: note,
              ...(decision === "reject"
                ? { state: "rejected" }
                : { verified_upi: b.upi_ref }),
            },
          },
        );
        if (decision === "approve")
          await settleBooking(q, tenant.id, id, "upi");
        await audit(q, tenant.id, user.id, "upi." + decision, id);
      });
    notifyProgramme();
    void notify(tenant.id);
    res.json({ ok: true });
  });
  r.post("/manage", async (req, res) => {
    const { tenant, user, platformActor } = res.locals;
    if (!platformActor) throw Error("Permission denied");
    const { kind, input, requestId } = z
      .object({
        kind: z.enum(["event", "deleteEvent", "restoreEvent", "issue"]),
        input: z.record(z.unknown()),
        requestId: z.string().uuid(),
      })
      .parse(req.body);
    // Administrative issuance is complimentary. Financial entries stay on the normal checkout path.
    const data =
      kind === "issue"
        ? {
            event_id: input.event_id,
            tier: input.tier,
            holder: input.holder,
            answers: input.answers,
            payment: "Complimentary",
            delivery: "Download",
          }
        : input;
    const result = await perform(user, tenant, kind, data, requestId);
    notifyProgramme(kind !== "issue");
    void notify(tenant.id);
    res.json(result);
  });
  r.get("/passes/:event", async (req, res) => {
    if (!res.locals.platformActor) throw Error("Permission denied");
    const page = z.coerce
      .number()
      .int()
      .min(1)
      .default(1)
      .parse(req.query.page);
    res.json(
      await transaction(res.locals.tenant.id, (q) =>
        q.passPage(req.params.event, page),
      ),
    );
  });
  r.post("/pass", async (req, res) => {
    const { tenant, user, platformActor } = res.locals;
    if (!platformActor) throw Error("Permission denied");
    const { id, holder, voidPass } = z
      .object({
        id: small,
        holder: small.optional(),
        voidPass: z.boolean().default(false),
      })
      .parse(req.body);
    if (!voidPass && !holder) throw Error("Enter holder");
    await transaction(tenant.id, async (q) => {
      const [ticket] = await q.change(
        "tickets",
        { id, used_at: null, voided_at: null },
        { $set: voidPass ? { voided_at: new Date() } : { holder } },
      );
      if (!ticket) throw Error("Pass unavailable or already admitted");
      if (ticket.bookingId) {
        const [b] = await q.find("bookings", { id: ticket.bookingId });
        const passes = b.passes.map((p: any) =>
          p.id !== id
            ? p
            : voidPass
              ? { id, holder: p.holder, voided: true, admit: p.admit }
              : { ...p, holder },
        );
        await q.change("bookings", { id: b.id }, { $set: { passes } });
      }
      await audit(
        q,
        tenant.id,
        user.id,
        voidPass ? "pass.voided" : "pass.corrected",
        id,
      );
    });
    notifyProgramme();
    void notify(tenant.id);
    res.json({ ok: true });
  });
  r.get("/bookings", async (_req, res) => {
    const { user, tenant } = res.locals;
    const rows = await transaction(tenant.id, (q) => q.bookingReport());
    if (
      user.role !== "owner" ||
      (user.department || "all") !== "all" ||
      user.support
    )
      for (const row of rows) {
        delete row.upi_ref;
        delete row.upi_payee;
        delete row.checkout_id;
        delete row.review_note;
      }
    res.json(rows);
  });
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
