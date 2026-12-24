import { googleSenders } from "./googleAccounts";
import { Router, type Request, type Response } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { query, transaction, audit, type Query } from "./db";
import { newCode, codeFields, numberOf } from "./tickets";
import { configFor } from "./provider-config";
import { ticketNumber } from "../shared/tickets";
import { mobile } from "../shared/model";
import { limited } from "./security";
import { ticketPdf } from "./pdf";
import { digest } from "./crypto";

export const invoiceMessage = (
  seller: string,
  ref: string,
  total: number,
  saved: number,
  status: string,
) =>
  [
    "Thank you for choosing " + seller + "!",
    "Invoice #" + ref + " · " + status,
    "*Amount  ₹" + (total / 100).toFixed(2) + "*",
    "Savings  ₹" + (saved / 100).toFixed(2),
    "Your itemised PDF is attached.",
  ].join("\n");
const channel = z.enum(["Email", "WhatsApp"]);
export async function deliveryState(q: Query, t: string, kind: string) {
  const cfg = await configFor(t);
  if (kind === "Email" && cfg.GOOGLE_MAIL === "1") {
    // A write conflict with disconnect forces a retry. No queued mail can
    // slip between revocation and pairing a different Google account.
    const [active] = await q.change(
      "integrations",
      {},
      { $inc: { googleQueueRevision: 1 } },
    );
    const tenant = await q.googleSubscription();
    if (!tenant || !googleSenders(active, tenant).length)
      throw Error("Google mail disconnected. Review the sender in Settings.");
    return "google";
  }
  if (
    kind === "Email"
      ? cfg.SMTP_URL && cfg.MAIL_FROM
      : cfg.WA_TOKEN && cfg.WA_PHONE_ID
  )
    return "pending";
  throw Error("Connect " + kind + " in Settings before sending.");
}
// One tenant-scoped pointer per document, version, channel and destination.
// Updating it in the same transaction as the outbox serializes double clicks.
export async function reservePdf(
  q: Query,
  t: string,
  document: string,
  kind: string,
  to: string,
) {
  const id =
    "pdf/" + digest(JSON.stringify([document, kind, to.trim().toLowerCase()]));
  const [last] = await q.find("operations", { id });
  if (last) {
    const [job] = await q.find("outbox", { id: last.job });
    if (
      job &&
      (["pending", "google", "leased", "sending"].includes(job.state) ||
        Date.now() - new Date(job.sent_at || job.created_at).getTime() < 60000)
    )
      throw Error(
        "This PDF was recently queued. Check PDF delivery before retrying.",
      );
  }
  const job = randomUUID();
  await q.change(
    "operations",
    { tenant_id: t, id },
    { $set: { kind: "pdf", job } },
    true,
  );
  return job;
}
export async function stageTicket(
  q: Query,
  t: string,
  id: string,
  kind: string,
  to: string,
  state: "waiting" | "draft" | "pending" | "google",
) {
  const [row] = await q.ticket({ id });
  if (!row || row.used_at || +new Date(row.ends_at) <= Date.now())
    throw Error("Pass unavailable");
  to =
    kind === "Email"
      ? z.string().trim().email().max(250).parse(to)
      : z
          .string()
          .regex(/^[1-9]\d{6,14}$/)
          .parse(mobile(to));
  if (row.job) {
    const [prior] = await q.find("outbox", { id: row.job });
    if (prior && ["sending", "leased"].includes(prior.state))
      throw Error("Delivery in progress");
    if (
      prior &&
      ["draft", "waiting", "pending", "google"].includes(prior.state)
    )
      await q.change(
        "outbox",
        { id: prior.id },
        { $set: { state: "cancelled" } },
      );
  }
  const job = randomUUID(),
    code = row.encodedCode ? numberOf(row) : newCode();
  await q.change(
    "tickets",
    { id },
    { $set: { job, ...(!row.encodedCode ? codeFields(code) : {}) } },
  );
  await q.insert("outbox", {
    tenant_id: t,
    id: job,
    kind,
    state,
    created_at: new Date(),
    payload: {
      to,
      ticket: id,
      event: row.event_id,
      expected: row.digest,
      filename: "Ticket-" + id.slice(-8) + ".pdf",
      subject: row.name + " · Entry ticket",
      message: [
        "🎟 " + row.name,
        row.holder,
        "Ticket " + ticketNumber(row.id),
        row.tier + " · Admit " + row.admit,
        row.venue,
        new Date(row.starts_at).toLocaleString("en-IN", {
          timeZone: "Asia/Kolkata",
        }) + " IST",
        "Your QR ticket is attached. Present it at the gate and keep it private.",
      ]
        .filter(Boolean)
        .join("\n"),
    },
  });
  return job;
}
export async function ticketFile(t: string, p: any, job?: string) {
  const [r] = await transaction(t, (q) =>
    q.ticket({ id: p.ticket, ...(job ? { job, digest: p.expected } : {}) }),
  );
  if (!r || !r.encodedCode || r.used_at || +new Date(r.ends_at) <= Date.now())
    throw Error("Ticket no longer available");
  return ticketPdf(r, numberOf(r));
}
export const dispatch = Router();
dispatch.use((req, res, next) => {
  const { user: u, tenant: t } = res.locals;
  if (!["manager", "owner"].includes(u.role) || !t.features.events || u.support)
    throw Error("Permission denied");
  next();
});
dispatch.get("/:event", async (req, res) => {
  const { user: u, tenant: t } = res.locals,
    event_id = req.params.event;
  if (u.event_id && u.event_id !== event_id) throw Error("Permission denied");
  const rows = await transaction(t.id, async (q) => {
    const [e] = await q.find("events", { id: event_id });
    if (!e) throw Error("Event unavailable");
    const tickets = await q.find(
      "tickets",
      { event_id, voided_at: null },
      { used_at: -1, issued_at: -1 },
      "id issued_at issued_by buyerName holder recipient payment tier admit used_at reported_at gate scanner scanner_id answers job encodedCode",
    );
    const jobs = new Map(
      (
        await q.find(
          "outbox",
          { id: { $in: tickets.map((r) => r.job).filter(Boolean) } },
          {},
          "id state kind payload.to providerStatus",
        )
      ).map((r) => [r.id, r]),
    );
    return tickets.map(({ encodedCode, ...r }) => {
      const j = jobs.get(r.job);
      return {
        ...r,
        number: numberOf({ ...r, encodedCode }),
        state: j?.state,
        providerStatus: j?.providerStatus,
        channel: j?.kind,
        to: j?.payload?.to,
        fields: (e.questions || []).map((f: any, i: number) => ({
          label: f.label,
          type: f.type,
          value: r.answers?.[i] || "",
        })),
      };
    });
  });
  res.json(rows);
});
dispatch.post("/:event", async (req, res) => {
  const { user: u, tenant: t } = res.locals,
    event_id = req.params.event;
  if (u.event_id && u.event_id !== event_id) throw Error("Permission denied");
  const a = z
    .object({
      action: z.enum(["stage", "draft", "waiting", "delete", "send", "file"]),
      ids: z
        .array(z.string().min(1).max(120))
        .min(1)
        .max(100)
        .refine((ids) => new Set(ids).size === ids.length),
      channel: channel.optional(),
      to: z.string().max(255).optional(),
      direct: z.boolean().optional(),
      confirmed: z.boolean().optional(),
      jobs: z.array(z.string().uuid()).max(100).optional(),
    })
    .parse(req.body);
  if (a.direct && (a.action !== "stage" || !a.confirmed || !a.jobs))
    throw Error("Confirm this ticket and recipient first");
  if (a.action === "send" && !a.confirmed)
    throw Error("Confirm the waiting list first");
  const result = await transaction(t.id, async (q) => {
    const [e] = await q.find("events", { id: event_id, deleted_at: null });
    if (!e) throw Error("Event unavailable");
    const rows = await q.find("tickets", {
      event_id,
      voided_at: null,
      id: { $in: a.ids },
    });
    if (rows.length !== a.ids.length) throw Error("Ticket unavailable");
    const states = new Map<string, string>();
    for (const r of rows) {
      if (a.action === "file") {
        if (
          rows.length !== 1 ||
          r.used_at ||
          +new Date(e.ends_at) <= Date.now()
        )
          throw Error("Ticket unavailable");
        const code = r.encodedCode ? numberOf(r) : newCode();
        if (!r.encodedCode)
          await q.change("tickets", { id: r.id }, { $set: codeFields(code) });
        return {
          ticket: {
            ...r,
            name: e.name,
            starts_at: e.starts_at,
            venue: e.venue,
          },
          code,
        };
      }
      if (a.action === "stage") {
        if (rows.length !== 1 || !a.to || !a.channel)
          throw Error("Provide a recipient");
        if (
          a.jobs &&
          (r.job ? a.jobs.length !== 1 || a.jobs[0] !== r.job : a.jobs.length)
        )
          throw Error("Delivery changed. Refresh and review the ticket again.");
        const [old] = r.job ? await q.find("outbox", { id: r.job }) : [];
        if (
          old &&
          ["pending", "google", "leased", "sending"].includes(old.state)
        )
          throw Error("Delivery already confirmed");
        await stageTicket(
          q,
          t.id,
          r.id,
          a.channel,
          a.to,
          a.direct ? await deliveryState(q, t.id, a.channel) : "waiting",
        );
      } else {
        const [job] = await q.find("outbox", {
          id: r.job || "",
          "payload.ticket": r.id,
        });
        if (!job || !a.jobs?.includes(job.id))
          throw Error("The list changed. Refresh and review it again.");
        const valid =
          a.action === "send" || a.action === "draft"
            ? ["waiting"]
            : a.action === "waiting"
              ? ["draft", "failed"]
              : ["waiting", "draft", "failed"];
        if (!valid.includes(job.state))
          throw Error("Only waiting tickets can be sent. Refresh the list.");
        let state: string = a.action === "delete" ? "cancelled" : a.action;
        if (a.action === "send") {
          if (
            r.used_at ||
            +new Date(e.ends_at) <= Date.now() ||
            job.payload.expected !== r.digest
          )
            throw Error("Remove used or expired passes from the waiting list.");
          if (!states.has(job.kind))
            states.set(job.kind, await deliveryState(q, t.id, job.kind));
          state = states.get(job.kind)!;
        }
        const changed = await q.change(
          "outbox",
          { id: job.id, state: job.state },
          {
            $set: {
              state,
              attempts: 0,
              next_attempt: new Date(),
              updated_at: new Date(),
            },
            ...(a.action === "delete" ? { $unset: { "payload.to": "" } } : {}),
          },
        );
        if (!changed.length) throw Error("List changed. Try again.");
      }
      await audit(
        q,
        t.id,
        u.id,
        a.direct ? "ticket.send" : "ticket." + a.action,
        r.id,
      );
    }
    return null;
  });
  if (result)
    return res
      .attachment("Ticket.pdf")
      .send(await ticketPdf(result.ticket, result.code));
  res.json({ ok: true, queued: a.direct || a.action === "send" });
});
export async function buyerDelivery(req: Request, res: Response) {
  const a = z
    .object({
      id: z.string().uuid(),
      ticket: z.string().uuid(),
      channel,
      confirmed: z.literal(true),
    })
    .parse(req.body);
  const buyer = res.locals.buyer;
  if (await limited("buyer-mail/" + buyer.id, 20))
    throw Error("Please try again later");
  const [booking] = await query.find("bookings", { id: a.id, state: "paid" });
  if (!booking) throw Error("Booking unavailable");
  const t = booking.tenant_id;
  await transaction(t, async (q) => {
    const [b] = await q.find("bookings", { id: a.id, state: "paid" });
    const p = b?.passes?.find((x: any) => x.id === a.ticket);
    if (!p || p.voided || (p.claimedBy || b.account_id) !== buyer.id)
      throw Error("Permission denied");
    const [r] = await q.ticket({ id: p.id, digest: digest(p.token) });
    if (!r) throw Error("Ticket unavailable");
    const kind = a.channel;
    const to =
      kind === "Email"
        ? buyer.email
        : r.answers?.[r.questions?.findIndex((f: any) => f.type === "tel")];
    if (!to) throw Error("No mobile number registered on this ticket");
    const state = await deliveryState(q, t, kind);
    const [prior] = r.job ? await q.find("outbox", { id: r.job }) : [];
    if (
      prior &&
      ["sending", "pending", "google", "leased"].includes(prior.state)
    )
      throw Error("Already queued");
    if (prior?.state === "draft")
      throw Error("Contact the organizer to release this draft");
    const job = await stageTicket(q, t, p.id, kind, to, "waiting");
    await q.change(
      "outbox",
      { id: job, state: "waiting" },
      { $set: { state } },
    );
    await audit(q, t, buyer.id, "wallet.send", p.id);
  });
  res.json({ ok: true });
}
