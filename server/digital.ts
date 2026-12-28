import { bookingMaintenance } from "./bookings";
import { renderPdf } from "./pdf";
import { billAmount } from "../shared/model";
import express from "express";
import { query, transaction, audit } from "./db";
import { configFor, connections } from "./integrations";
import { seal, open, digest } from "./crypto";
export const billToken = (t: string, id: string) =>
  seal({ p: "bill", t, id, exp: Date.now() + 365 * 86400000 });
async function gateway(t: string, path: string, body?: unknown) {
  const c = await configFor(t);
  if (!c.RAZORPAY_KEY || !c.RAZORPAY_SECRET)
    throw Error("The merchant has not configured Razorpay");
  const r = await fetch("https://api.razorpay.com/v1/payment_links" + path, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization:
        "Basic " +
        Buffer.from(c.RAZORPAY_KEY + ":" + c.RAZORPAY_SECRET).toString(
          "base64",
        ),
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(9000),
  });
  if (!r.ok) throw Error("Payment provider unavailable");
  return r.json() as Promise<any>;
}
const reference = (b: any) =>
  digest(b.tenant_id + "/" + b.id + "/" + b.version).slice(0, 36);
export async function reconcileBill(b: any) {
  if (!b.gateway_id || b.paid_at) return;
  const remote = await gateway(
    b.tenant_id,
    "/" + encodeURIComponent(b.gateway_id),
  );
  if (
    remote.id !== b.gateway_id ||
    remote.reference_id !== reference(b) ||
    remote.currency !== "INR" ||
    remote.amount !== b.total
  )
    return;
  if (remote.status === "paid" && remote.amount_paid === b.total)
    await transaction(b.tenant_id, async (q) => {
      const changed = await q.change(
        "bills",
        { id: b.id, gateway_id: b.gateway_id, paid_at: null },
        { $set: { paid_at: new Date() } },
      );
      if (changed.length)
        await audit(q, b.tenant_id, "Razorpay", "bill.paid", b.id);
    });
  else if (["cancelled", "expired"].includes(remote.status))
    await query.change(
      "bills",
      {
        tenant_id: b.tenant_id,
        id: b.id,
        gateway_id: b.gateway_id,
        paid_at: null,
      },
      { $set: { gateway_id: null, gateway_url: null }, $inc: { version: 1 } },
    );
}
export function digitalRoutes() {
  const r = express.Router();
  r.get("/:token{/pdf}", async (req, res) => {
    const { t, id } = open(req.params.token, "bill");
    let [b] = await query.find("bills", {
      tenant_id: t,
      id: id,
      $or: [
        { paid_at: null },
        { paid_at: { $gt: new Date(Date.now() - 60 * 86400000) } },
      ],
    });
    if (!b)
      return res.status(410).json({ error: "Bill expired or unavailable" });
    if (b.gateway_id && !b.paid_at) {
      await reconcileBill(b).catch(() => {});
      [b] = await query.find("bills", { tenant_id: t, id: id });
    }
    const [tenant] = await query.find("tenants", { id: t }, {}, "name brand");
    delete tenant.brand.couponCode;
    delete tenant.brand.couponPercent;
    if (req.path.endsWith("/pdf")) {
      const bytes = await digitalPdf(b, tenant);
      return res.attachment(b.reference + ".pdf").send(bytes);
    }
    res.json({
      reference: b.reference,
      document: b.document,
      total: b.total,
      paid_at: b.paid_at,
      canPay:
        !b.paid_at &&
        b.total > 0 &&
        b.document.currency === "INR" &&
        (await connections(t))["Digital bills (Razorpay)"],
      tenant,
    });
  });
  r.post("/:token/pay", async (req, res) => {
    const { t, id } = open(req.params.token, "bill");
    const url = await transaction(t, async (q) => {
      const [b] = await q.find("bills", { id: id });
      if (!b || b.paid_at || b.total <= 0 || b.document.currency !== "INR")
        throw Error("Bill is unavailable for payment");
      if (b.gateway_url) return b.gateway_url;
      const ref = reference(b);
      let result;
      try {
        result = await gateway(t, "", {
          reference_id: ref,
          amount: b.total,
          currency: "INR",
          accept_partial: false,
          description: b.reference,
          callback_url:
            (process.env.PUBLIC_BASE_URL || "http://localhost:3000").replace(
              /\/$/,
              "",
            ) +
            "/bill/" +
            req.params.token,
          callback_method: "get",
        });
      } catch (err) {
        const found = await gateway(t, "?reference_id=" + ref);
        result = found.payment_links?.find((x: any) => x.reference_id === ref);
        if (!result) throw err;
      }
      if (
        result.reference_id !== ref ||
        typeof result.id !== "string" ||
        result.amount !== b.total ||
        result.currency !== "INR" ||
        !/^https:\/\//.test(result.short_url)
      )
        throw Error("Unexpected payment link");
      await q.change(
        "bills",
        { id: id },
        { $set: { gateway_id: result.id, gateway_url: result.short_url } },
      );
      return result.short_url;
    });
    res.json({ url });
  });
  return r;
}
export async function expirePaidBills() {
  await query.archiveBills();
}
export async function billMaintenance() {
  await expirePaidBills();
  await bookingMaintenance();
  const pending = await query.find(
    "bills",
    { paid_at: null, gateway_id: { $ne: null } },
    { checked_at: 1 },
    "",
    20,
  );
  for (const b of pending) {
    await query.change(
      "bills",
      { tenant_id: b.tenant_id, id: b.id },
      { $set: { checked_at: new Date() } },
    );
    await reconcileBill(b).catch(() => {});
  }
}
export function maintainBills() {
  setInterval(
    () =>
      billMaintenance().catch(() =>
        console.error("Bill maintenance unavailable"),
      ),
    60000,
  ).unref();
}

export async function digitalPdf(b: any, tenant: any, native = false) {
  const d = b.document;
  return renderPdf(
    {
      ...billAmount(d.items, d.couponPercent),
      coupon: d.coupon,
      customer: d.customer + " " + d.address,
      reference: b.reference,
      payments: [],
    },
    tenant,
    d.date + "   Due " + d.due,
    b.paid_at ? "Paid" : b.total ? "Payment pending" : "No payment due",
    !b.paid_at && b.total ? d.payment : "",
    "Scan to pay",
    d.notes,
    native,
  );
}
