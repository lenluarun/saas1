import { receiptPdf } from "./pdf";
import { open } from "./crypto";
import { createHmac } from "node:crypto";
import nodemailer from "nodemailer";
import { query, transaction } from "./db";
import { configFor } from "./provider-config";
export { configFor } from "./provider-config";
export async function connections(tenant = "maple") {
  const c = await configFor(tenant);
  return {
    "Event tickets (Stripe)": !!(
      c.STRIPE_KEY &&
      (c.STRIPE_BOOKING_SECRET || c.STRIPE_WEBHOOK_SECRET)
    ),
    "Digital bills (Razorpay)": !!(c.RAZORPAY_KEY && c.RAZORPAY_SECRET),
    Stripe: !!(c.STRIPE_KEY && c.STRIPE_WEBHOOK_SECRET),
    Razorpay: !!(
      c.RAZORPAY_KEY &&
      c.RAZORPAY_SECRET &&
      c.RAZORPAY_WEBHOOK_SECRET
    ),
    Email: !!(c.SMTP_URL && c.MAIL_FROM),
    SMS: !!(c.TWILIO_SID && c.TWILIO_TOKEN && c.TWILIO_FROM),
    WhatsApp: !!(c.WA_PHONE_ID && c.WA_TOKEN),
    Accounting: !!(c.ACCOUNTING_URL && c.ACCOUNTING_SECRET),
    Dispatch: !!(c.DISPATCH_URL && c.DISPATCH_SECRET),
  };
}
async function send(url: string, init: RequestInit) {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw Error("Provider returned " + r.status);
  return r;
}
// Generate the attachment in the job itself. A Worker cannot rely on
// recursively fetching its own public origin or reading local file paths.
async function attachment(tenant: string, link: string) {
  const url = new URL(link);
  const token = url.pathname.split("/").at(-2)!;
  const claim = open(token, "receipt");
  if (claim.t !== tenant) throw Error("Receipt unavailable");
  const [sale] = await transaction(tenant, (q) =>
    q.sales({
      id: claim.id,
      created_at: { $gt: new Date(Date.now() - 60 * 86400000) },
    }),
  );
  if (!sale) throw Error("Receipt unavailable");
  const seller =
    sale.seller ||
    (await query.find("tenants", { id: tenant }, {}, "name brand"))[0];
  return receiptPdf(sale, seller, url.origin + "/r/" + token);
}
async function deliver(row: any) {
  const p = row.payload,
    c = await connections(row.tenant_id),
    env = await configFor(row.tenant_id);
  if (row.kind === "Email" && c.Email) {
    await nodemailer.createTransport(env.SMTP_URL!).sendMail({
      from: env.MAIL_FROM,
      to: p.to,
      subject: p.subject,
      text: p.message,
      attachments: p.pdf
        ? [
            {
              filename: p.filename,
              content: await attachment(row.tenant_id, p.pdf),
              contentType: "application/pdf",
            },
          ]
        : [],
    });
    return;
  }
  if (row.kind === "SMS" && c.SMS) {
    await send(
      "https://api.twilio.com/2010-04-01/Accounts/" +
        env.TWILIO_SID +
        "/Messages.json",
      {
        method: "POST",
        headers: {
          Authorization:
            "Basic " +
            Buffer.from(env.TWILIO_SID + ":" + env.TWILIO_TOKEN).toString(
              "base64",
            ),
        },
        body: new URLSearchParams({
          From: env.TWILIO_FROM!,
          To: p.to,
          Body: p.message,
        }),
      },
    );
    return;
  }
  if (row.kind === "WhatsApp" && c.WhatsApp) {
    await send(
      "https://graph.facebook.com/v22.0/" + env.WA_PHONE_ID + "/messages",
      {
        method: "POST",
        headers: {
          Authorization: "Bearer " + env.WA_TOKEN,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          to: p.to,
          ...(p.pdf
            ? {
                type: "document",
                document: {
                  link: p.pdf,
                  filename: p.filename,
                  caption: p.message,
                },
              }
            : { type: "text", text: { body: p.message } }),
        }),
      },
    );
    return;
  }
  const prefix =
    row.kind === "Dispatch"
      ? "DISPATCH"
      : row.kind === "Accounting"
        ? "ACCOUNTING"
        : "";
  if (prefix && env[prefix + "_URL"] && env[prefix + "_SECRET"]) {
    const body = JSON.stringify({ id: row.id, tenant_id: row.tenant_id, ...p });
    await send(env[prefix + "_URL"]!, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Tillmark-Event": row.id,
        "X-Tillmark-Signature": createHmac("sha256", env[prefix + "_SECRET"]!)
          .update(body)
          .digest("hex"),
      },
      body,
    });
    return;
  }
  throw Error("Provider unavailable");
}
export async function dispatchJobs() {
  const rows = await transaction(null, (q) => q.claimJobs());
  for (const r of rows) {
    try {
      await deliver(r);
      await query.change(
        "outbox",
        { tenant_id: r.tenant_id, id: r.id, state: "sending", lease: r.lease },
        { $set: { state: "sent" } },
      );
    } catch {
      await query.change(
        "outbox",
        { tenant_id: r.tenant_id, id: r.id, state: "sending", lease: r.lease },
        {
          $inc: { attempts: 1 },
          $set: {
            state: r.attempts >= 7 ? "failed" : "pending",
            next_attempt: new Date(
              Date.now() + 60000 * Math.min(128, 2 ** r.attempts),
            ),
          },
        },
      );
    }
  }
}
export function startWorker() {
  setInterval(
    () => dispatchJobs().catch(() => console.error("Outbox unavailable")),
    15000,
  ).unref();
}
