import { createHmac } from "node:crypto";
import nodemailer from "nodemailer";
import { query, transaction } from "./db";
import { configFor } from "./provider-config";
export { configFor } from "./provider-config";
export function connections(tenant = "maple") {
  const c = configFor(tenant);
  return {
    "Event tickets (Stripe)": !!(c.STRIPE_KEY && (c.STRIPE_BOOKING_SECRET || c.STRIPE_WEBHOOK_SECRET)),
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
async function deliver(row: any) {
  const p = row.payload,
    c = connections(row.tenant_id),
    env = configFor(row.tenant_id);
  if (row.kind === "Email" && c.Email) {
    await nodemailer
      .createTransport(env.SMTP_URL!)
      .sendMail({
        from: env.MAIL_FROM,
        to: p.to,
        subject: p.subject,
        text: p.message,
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
          type: "text",
          text: { body: p.message },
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
export function startWorker() {
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      const rows = await transaction(null, (q) =>
        q(
          "UPDATE outbox SET state='sending', next_attempt=now()+interval '2 minutes' WHERE (tenant_id,id) IN (SELECT tenant_id,id FROM outbox WHERE state IN ('pending','sending') AND next_attempt<=now() AND attempts<8 ORDER BY next_attempt LIMIT 10 FOR UPDATE SKIP LOCKED) RETURNING *",
        ),
      );
      for (const r of rows) {
        try {
          await deliver(r);
          await query(
            "update outbox set state='sent' where tenant_id=$1 and id=$2",
            [r.tenant_id, r.id],
          );
        } catch {
          await query(
            "update outbox set state=case when attempts>=7 then 'failed' else 'pending' end,attempts=attempts+1,next_attempt=now()+($3 * interval '1 minute') where tenant_id=$1 and id=$2",
            [r.tenant_id, r.id, Math.min(128, 2 ** r.attempts)],
          );
        }
      }
    } catch {
      console.error("Delivery worker unavailable");
    } finally {
      busy = false;
    }
  }, 15000);
  timer.unref();
}
