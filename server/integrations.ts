import { ticketFile } from "./dispatch";
import { digitalPdf } from "./digital";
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
    Email: !!(c.SMTP_URL && c.MAIL_FROM) || c.GOOGLE_MAIL === "1",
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
async function attachment(tenant: string, link: string, width?: string) {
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
  return receiptPdf(sale, seller, url.origin + "/r/" + token, width);
}
export async function fileFor(row: any) {
  const t = row.tenant_id,
    p = row.payload;
  if (p.ticket) return ticketFile(t, p, row.id);
  if (p.bill) {
    const [b] = await query.find("bills", {
      tenant_id: t,
      id: p.bill,
      version: p.version,
    });
    const [seller] = await query.find("tenants", { id: t }, {}, "name brand");
    if (!b || !seller) throw Error("Invoice unavailable");
    return digitalPdf(b, seller);
  }
  if (p.pdf) return attachment(t, p.pdf, p.width);
}
export function htmlBody(text: string, seller?: { name: string; brand?: any }) {
  const escape = (s: string) =>
    s
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  const logo = String(seller?.brand?.logo || "");
  const care = String(seller?.brand?.invoice?.support || "");
  return (
    '<div style="font:16px Arial;color:#112338;line-height:1.7">' +
    (seller
      ? '<div style="background:#132337;padding:16px;color:white;font-weight:bold">' +
        (/^https:\/\//i.test(logo)
          ? '<img alt="" height="36" src="' + escape(logo) + '"> '
          : "") +
        escape(seller.name) +
        "</div>"
      : "") +
    text
      .split("\n")
      .map(
        (s, i) =>
          '<div style="' +
          (s.startsWith("*")
            ? "background:#ffda24;padding:10px;font-weight:bold;font-size:22px"
            : i === 0
              ? "font-weight:bold;font-size:18px"
              : "") +
          '">' +
          escape(s.replace(/^\*|\*$/g, "")) +
          "</div>",
      )
      .join("") +
    (care
      ? '<p style="border-top:1px solid #aaa">Customer care · ' +
        escape(care) +
        "</p>"
      : "") +
    "</div>"
  );
}
export async function brandedEmail(row: any) {
  const [seller] = await query.find(
    "tenants",
    { id: row.tenant_id },
    {},
    "name brand",
  );
  return htmlBody(row.payload.message, seller);
}
async function deliver(row: any) {
  const p = row.payload,
    c = await connections(row.tenant_id),
    env = await configFor(row.tenant_id);
  if (row.kind === "Email" && env.SMTP_URL && env.MAIL_FROM) {
    const file = await fileFor(row);
    await nodemailer.createTransport(env.SMTP_URL!).sendMail({
      from: env.MAIL_FROM,
      to: p.to,
      subject: p.subject,
      text: p.message,
      html: await brandedEmail(row),
      attachments: file
        ? [
            {
              filename: p.filename,
              content: file,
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
    const file = await fileFor(row);
    let mediaId;
    if (file) {
      const form = new FormData();
      form.append("messaging_product", "whatsapp");
      form.append("type", "application/pdf");
      form.append(
        "file",
        new Blob([new Uint8Array(file)], { type: "application/pdf" }),
        p.filename,
      );
      const upload = await send(
        "https://graph.facebook.com/v22.0/" + env.WA_PHONE_ID + "/media",
        {
          method: "POST",
          headers: { Authorization: "Bearer " + env.WA_TOKEN },
          body: form,
        },
      );
      mediaId = ((await upload.json()) as any).id;
      if (!mediaId) throw Error("Upload unavailable");
    }
    const response = await send(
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
          ...(mediaId && env.WA_TEMPLATE
            ? {
                type: "template",
                template: {
                  name: env.WA_TEMPLATE,
                  language: { code: env.WA_LANGUAGE },
                  components: [
                    {
                      type: "header",
                      parameters: [
                        {
                          type: "document",
                          document: { id: mediaId, filename: p.filename },
                        },
                      ],
                    },
                    {
                      type: "body",
                      parameters: [
                        {
                          type: "text",
                          text: p.message.replace(/\s+/g, " ").slice(0, 900),
                        },
                      ],
                    },
                  ],
                },
              }
            : mediaId
              ? {
                  type: "document",
                  document: {
                    id: mediaId,
                    filename: p.filename,
                    caption: p.message,
                  },
                }
              : { type: "text", text: { body: p.message } }),
        }),
      },
    );
    const providerId = ((await response.json()) as any).messages?.[0]?.id;
    if (typeof providerId !== "string" || !providerId)
      throw Error("Acceptance unknown");
    return providerId;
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
      const providerId = await deliver(r);
      await query.change(
        "outbox",
        { tenant_id: r.tenant_id, id: r.id, state: "sending", lease: r.lease },
        {
          $set: {
            state: "sent",
            sent_at: new Date(),
            ...(providerId ? { providerId } : {}),
          },
          $unset: { problem: "" },
        },
      );
    } catch (error) {
      const document =
        ["Email", "WhatsApp"].includes(r.kind) && !!r.payload?.filename;
      const problem =
        error instanceof Error &&
        /^Provider returned [0-9]{3}$/.test(error.message)
          ? error.message
          : "Delivery unconfirmed. Check the recipient and provider before retrying.";
      await query.change(
        "outbox",
        { tenant_id: r.tenant_id, id: r.id, state: "sending", lease: r.lease },
        {
          $inc: { attempts: 1 },
          $set: {
            state: document || r.attempts >= 7 ? "failed" : "pending",
            problem,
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
