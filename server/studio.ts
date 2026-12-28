import { pageFields, storePoster } from "./listing";
export { storePoster } from "./listing";
import { deliveryState, invoiceMessage, reservePdf } from "./dispatch";
import { billAmount, upiUri } from "../shared/model";
import { billToken } from "./digital";
import express from "express";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { transaction, audit } from "./db";
import { allow, perform, tiers } from "./operations";
import { checkPassword } from "./crypto";
import { limited, verifyFactor } from "./security";
import { query } from "./db";
import { settleBooking, reconcileBooking } from "./bookings";
import { notify, notifyProgramme } from "./live";
import { eventSlug } from "./db";
import { invoiceNumber } from "./invoices";
import { small, document, priceDocument } from "./billDocument";
import { billingDesk } from "./billingDesk";
export function studioRoutes() {
  const r = express.Router();
  r.use((_req, res, next) => {
    allow(res.locals.user, ["owner", "manager"]);
    next();
  });
  r.use(billingDesk());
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
            "id reference version document total updated_at paid_at receipts collected gateway_id gateway_pending quotation",
          )
          .then((rows) =>
            rows.map(({gateway_id,gateway_pending,receipts,...b}) => ({
              ...b,
              ...(!res.locals.user.support && {receipts}),
              gatewayActive: !!(gateway_id || gateway_pending),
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
          operation: z.string().uuid().optional(),
          version: z.number().int().nonnegative(),
          document,
        })
        .parse(req.body),
      d = a.document;
    const total = priceDocument(d,tenant);
    if (d.merchantUpi) {
      if (!tenant.brand.upi)
        throw Error("Set your merchant UPI ID in Settings");
      d.payment = total ? upiUri(tenant, total) : "";
    }
    const row = await transaction(tenant.id, async (q) => {
      if (a.operation) {
        const inserted = await q.insertOnce("operations", {tenant_id:tenant.id,id:a.operation},
          {kind:"saveBill",actor:user.id,result:{}});
        if (!inserted.length) {
          const [old] = await q.find("operations",{id:a.operation,kind:"saveBill",actor:user.id});
          if (!old?.result?.id) throw Error("Operation conflict");
          const [saved] = await q.find("bills",{id:old.result.id,...((user.department||"all")==="all"?{}:{department:user.department})});
          if (!saved) throw Error("Bill unavailable");
          return saved;
        }
      }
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
            gateway_pending: null,
            receipts: null,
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
      if (a.operation) await q.change("operations",{id:a.operation},{$set:{result:{id:bill.id}}});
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
  r.get("/listings", async (req, res) => {
    const id = z.string().min(1).max(150).optional().parse(req.query.id);
    res.json(
      await transaction(res.locals.tenant.id, (q) =>
        q.listings(Boolean(res.locals.platformActor), id),
      ),
    );
  });
  r.post("/listings", async (req, res) => {
    const { user, tenant } = res.locals;
    if (!tenant.features.events) throw Error("Ticketing is unavailable");
    const a = z
      .object({
        id: z.string().max(150),
        published: z.boolean(),
        ...pageFields.shape,
        pageVersion: z.number().int().nonnegative().optional(),
        details: z
          .object({
            name: small,
            venue: small,
            tiers,
            starts_at: z.string().datetime(),
            ends_at: z.string().datetime(),
          })
          .optional(),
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
    const { enabled, vpa, password, code } = z
      .object({
        enabled: z.boolean(),
        vpa: z
          .string()
          .trim()
          .toLowerCase()
          .max(150)
          .regex(/^$|^[a-z0-9._-]{2,}@[a-z0-9.-]{2,}$/),
        password: z.string().max(128),
        code: z.string().trim().max(12).default(""),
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
    if (!(await verifyFactor(staff, code))) throw Error("Enter a fresh authenticator code");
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
    notifyProgramme(true);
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
    const { id, decision, amount, reference, note, checkout } = z
      .object({
        id: z.string().uuid(),
        decision: z.enum(["approve", "reject", "check"]),
        amount: z.number().int().optional(),
        reference: z.string().optional(),
        checkout: z.string().trim().max(255).regex(/^cs_[A-Za-z0-9_]+$/).optional(),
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
      await reconcileBooking(b, checkout);
      if (checkout) await transaction(tenant.id, async q => {
        await audit(q, tenant.id, user.id, "stripe.reconcile", id);
      });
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
    const result = await perform(
      user,
      tenant,
      kind,
      data,
      requestId,
      req.app.locals.media,
    );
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
  r.get("/reconciliation", async (req, res) => {
    const { tenant, user } = res.locals;
    if (user.role !== "owner" || (user.department || "all") !== "all" || user.support)
      throw Error("Permission denied");
    const filters = z.object({
      page: z.coerce.number().int().min(0).max(1000000).default(0),
      status: z.enum(["","review","reserved","paid","rejected","expired"]).default(""),
      provider: z.enum(["","stripe","upi","free"]).default(""),
      event: z.string().max(120).default(""),
      search: z.string().trim().max(80).default(""),
    }).parse(req.query);
    const rows = await transaction(tenant.id, q => q.bookingReport(filters));
    res.json({ rows: rows.slice(0,40), hasMore: rows.length > 40 });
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
