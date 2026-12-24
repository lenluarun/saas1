import { randomUUID, createHmac, timingSafeEqual } from "node:crypto";
import type { Request, Response } from "express";
import { z } from "zod";
import { query, transaction, audit } from "./db";
import { allow, base } from "./operations";
import { seal } from "./crypto";
import { invoiceNumber } from "./invoices";
import { notify } from "./live";
import { configFor, connections } from "./integrations";
import { calculate, type User, type Product } from "../shared/model";
export async function orderPayment(
  user: User,
  orderId: string,
  provider: "Stripe" | "Razorpay",
) {
  allow(user, ["owner", "manager"]);
  const t = user.tenant_id,
    c = await configFor(t);
  if (!(await connections(t))[provider])
    throw Error("Configure gateway credentials and webhook secret");
  const [seller] = await query.find("tenants", { id: t }, {}, "name brand");
  const link = await transaction(t, async (q) => {
    const [o] = await q.find("orders", { id: orderId });
    if (!o) throw Error("Order unavailable");
    const [prior] = await q.find("gateway_sessions", { order_id: o.id });
    if (prior) {
      if (prior.state === "paid") throw Error("Order already paid");
      if (provider !== prior.provider)
        throw Error("A different gateway is already assigned");
      return prior;
    }
    const bill = calculate(
      await q.find<Product>("products", {
        id: { $in: o.items.map((l: any) => l.product_id) },
      }),
      o.items,
    );
    if (bill.total < 1) throw Error("A payment link requires a positive total");
    const id = randomUUID();
    const [draft] = await q.insert("gateway_sessions", {
      tenant_id: t,
      id: id,
      order_id: o.id,
      created_at: new Date(),
      // Stripe compares the entire request on an idempotent retry, including the signed callback URL.
      track:
        base() +
        "/track/" +
        seal({ t, id: orderId, p: "order", exp: Date.now() + 86400000 * 90 }),
      provider: provider,
      bill: {
        ...bill,
        seller,
        currency: seller.brand.currency || "INR",
      },
      actor: user.name,
    });
    return draft;
  });
  if (link.url) return { url: link.url };
  const track =
    link.track ||
    base() +
      "/track/" +
      seal({ t, id: orderId, p: "order", exp: Date.now() + 86400000 * 90 });
  let url: string, external: string;
  if (provider === "Stripe") {
    if (
      !link.created_at ||
      Date.now() - Number(new Date(link.created_at)) >= 86400000
    )
      throw Error(
        "Verify the original Stripe checkout before requesting a new link.",
      );
    const data = new URLSearchParams({
      mode: "payment",
      success_url: track,
      cancel_url: track,
      client_reference_id: link.id,
      "metadata[tillmark_id]": link.id,
      "line_items[0][price_data][currency]": (
        link.bill.currency || "INR"
      ).toLowerCase(),
      "line_items[0][price_data][product_data][name]": "Order payment",
      "line_items[0][price_data][unit_amount]": String(link.bill.total),
      "line_items[0][quantity]": "1",
    });
    const r = await fetch("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + c.STRIPE_KEY,
        "Idempotency-Key": link.id,
      },
      body: data,
      signal: AbortSignal.timeout(12000),
    });
    if (!r.ok) throw Error("Stripe could not create the checkout");
    const json: any = await r.json();
    if (
      !/^cs_[\w-]+$/.test(json.id) ||
      json.client_reference_id !== link.id ||
      json.amount_total !== link.bill.total ||
      json.currency !== (link.bill.currency || "INR").toLowerCase() ||
      json.status !== "open"
    )
      throw Error("Stripe checkout details could not be verified");
    url = json.url;
    external = json.id;
  } else {
    const headers = {
      Authorization:
        "Basic " +
        Buffer.from(c.RAZORPAY_KEY + ":" + c.RAZORPAY_SECRET).toString(
          "base64",
        ),
      "Content-Type": "application/json",
    };
    const payload = {
      amount: link.bill.total,
      currency: link.bill.currency || "INR",
      reference_id: link.id,
      accept_partial: false,
      description: "Order payment",
      callback_url: track,
      callback_method: "get",
    };
    let r = await fetch("https://api.razorpay.com/v1/payment_links", {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(12000),
    });
    let json: any;
    if (!r.ok) {
      r = await fetch(
        "https://api.razorpay.com/v1/payment_links?reference_id=" + link.id,
        { headers, signal: AbortSignal.timeout(12000) },
      );
      if (!r.ok) throw Error("Razorpay could not create the link");
      json = ((await r.json()) as any).payment_links?.find(
        (x: any) => x.reference_id === link.id,
      );
      if (!json) throw Error("Razorpay payment link unavailable");
    } else json = await r.json();
    if (
      json.reference_id !== link.id ||
      json.amount !== link.bill.total ||
      json.currency !== payload.currency ||
      typeof json.id !== "string" ||
      !json.id
    )
      throw Error("Unexpected Razorpay payment link");
    url = json.short_url;
    external = json.id;
  }
  z.string()
    .url()
    .regex(/^https:\/\//)
    .parse(url);
  const saved = await transaction(t, (q) =>
    q.change(
      "gateway_sessions",
      {
        id: link.id,
        state: "pending",
        $or: [{ external_id: null }, { external_id: external }],
      },
      { $set: { url: url, external_id: external } },
    ),
  );
  if (!saved.length)
    throw Error("Payment status changed. Refresh the order before continuing.");
  return { url };
}
const equal = (value: string, expected: string) => {
  const a = Buffer.from(value),
    b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
};
export async function gatewayWebhook(req: Request, res: Response) {
  const provider =
    req.params.provider === "stripe"
      ? "Stripe"
      : req.params.provider === "razorpay"
        ? "Razorpay"
        : null;
  if (!provider) return res.sendStatus(404);
  const raw = req.body as Buffer;
  let event: any;
  try {
    event = JSON.parse(raw.toString("utf8"));
  } catch {
    return res.sendStatus(400);
  }
  const object =
    provider === "Stripe"
      ? event.data?.object
      : event.payload?.payment_link?.entity;
  const id =
    provider === "Stripe" ? object?.client_reference_id : object?.reference_id;
  if (typeof id !== "string" || id.length > 64) return res.sendStatus(400);
  const [draft] = await query.find("gateway_sessions", {
    id: id,
    provider: provider,
  });
  if (!draft) return res.sendStatus(404);
  const c = await configFor(draft.tenant_id);
  if (provider === "Stripe") {
    const header = req.get("stripe-signature") || "",
      timestamp =
        header
          .split(",")
          .find((s) => s.startsWith("t="))
          ?.slice(2) || "";
    if (
      !c.STRIPE_WEBHOOK_SECRET ||
      !/^\d+$/.test(timestamp) ||
      Math.abs(Date.now() / 1000 - Number(timestamp)) > 300
    )
      return res.sendStatus(401);
    const expected = createHmac("sha256", c.STRIPE_WEBHOOK_SECRET)
      .update(timestamp + ".")
      .update(raw)
      .digest("hex");
    if (
      !header
        .split(",")
        .filter((x) => x.startsWith("v1="))
        .some((x) => equal(x.slice(3), expected))
    )
      return res.sendStatus(401);
    if (
      ![
        "checkout.session.completed",
        "checkout.session.async_payment_succeeded",
      ].includes(event.type) ||
      object.payment_status !== "paid"
    )
      return res.sendStatus(204);
    if (
      object.amount_total !== draft.bill.total ||
      object.currency !== (draft.bill.currency || "INR").toLowerCase()
    )
      return res.sendStatus(409);
  } else {
    if (
      !c.RAZORPAY_WEBHOOK_SECRET ||
      !equal(
        req.get("x-razorpay-signature") || "",
        createHmac("sha256", c.RAZORPAY_WEBHOOK_SECRET)
          .update(raw)
          .digest("hex"),
      )
    )
      return res.sendStatus(401);
    if (event.event !== "payment_link.paid") return res.sendStatus(204);
    if (
      !draft.external_id ||
      object.status !== "paid" ||
      object.amount !== draft.bill.total
    )
      return res.sendStatus(409);
    if (
      object.amount_paid !== draft.bill.total ||
      object.currency !== (draft.bill.currency || "INR")
    )
      return res.sendStatus(409);
  }
  if (draft.external_id && draft.external_id !== object.id)
    return res.sendStatus(409);
  await transaction(draft.tenant_id, async (q) => {
    const [row] = await q.find("gateway_sessions", { id: id });
    if (row.external_id && row.external_id !== object.id)
      throw Error("Checkout reference changed");
    if (row.state === "paid") return;
    const [o] = await q.find("orders", { id: row.order_id }),
      bill = row.bill;
    const ref = await invoiceNumber(q, row.tenant_id);
    await q.insert("sales", {
      tenant_id: row.tenant_id,
      id: id,
      reference: ref,
      customer: o.customer,
      channel: "E-commerce",
      subtotal: bill.subtotal,
      discount: bill.discount,
      tax: bill.tax,
      total: bill.total,
      cashier: row.actor,
      seller: bill.seller || null,
    });
    for (const l of bill.items)
      await q.insert("sale_lines", {
        tenant_id: row.tenant_id,
        sale_id: id,
        product_id: l.product_id,
        qty: l.qty,
        name: l.name,
        hsn: l.hsn,
        price: l.price,
        tax: l.tax,
        discount: l.discount,
        tax_amount: l.tax_amount,
        total: l.total,
      });
    await q.insert("payments", {
      tenant_id: row.tenant_id,
      sale_id: id,
      method: "Card",
      ref: object.id,
      amount: bill.total,
    });
    await q.change(
      "gateway_sessions",
      { id: id },
      { $set: { state: "paid", external_id: object.id } },
    );
    await audit(q, row.tenant_id, provider, "order.paid", o.id);
    if ((await connections(row.tenant_id)).Accounting)
      await q.insert("outbox", {
        tenant_id: row.tenant_id,
        id: randomUUID(),
        kind: "Accounting",
        payload: {
          type: "order.paid",
          id,
          order: o.reference,
          ...bill,
        },
      });
  });
  void notify(draft.tenant_id);
  res.sendStatus(204);
}
