import { pageFields, storePoster } from "./listing";
import { debitAmount, remaining, quoteReturn } from "../shared/returns";
import { validGstin } from "../shared/gst";
import {
  newCode,
  codeFields,
  questions,
  validateAnswers,
  scanTicket,
} from "./tickets";
import { savings } from "../shared/invoice";
import {
  invoiceMessage,
  stageTicket,
  deliveryState,
  reservePdf,
} from "./dispatch";
import { installCatalog } from "./catalog";
import { mobile } from "../shared/model";
import { connection, dayStart } from "./db";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { audit, transaction, type Query } from "./db";
import {
  calculate,
  type User,
  type Product,
  type Tenant,
  type Role,
} from "../shared/model";
import { invoiceNumber } from "./invoices";
import { seal, digest, hashPassword } from "./crypto";
import { connections } from "./integrations";
import { receive, consume, restore } from "./stock";
import { allocate, moveStock } from "../shared/putAway";
const text = z.string().trim().min(1).max(250);
const line = z.object({
  product_id: text,
  qty: z.number().positive().max(100000),
});
const pay = z.object({
  ref: z.string().trim().max(80).optional(),
  method: z.enum(["Cash", "Card", "UPI", "Wallet", "Store credit"]),
  amount: z.number().int().nonnegative().max(2147483647).max(100000000),
});
export const tiers = z
  .array(
    z.object({
      name: text,
      price: z.number().int().nonnegative().max(2147483647),
      capacity: z.number().int().positive().max(2147483647),
      group: z.number().int().positive().max(2147483647).max(1000),
    }),
  )
  .min(1)
  .max(30);
const day = 86400000;
export const base = () =>
  process.env.PUBLIC_BASE_URL?.replace(/\/$/, "") || "http://localhost:3000";
export function allow(user: User, roles: Role[]) {
  if (!roles.includes(user.role)) throw Error("Permission denied");
}
function roleFeature(t: Tenant, key: string) {
  if (t.features[key] === false)
    throw Error("Feature disabled for this workspace");
}
export function salesChannels(tenant: Tenant) {
  return [
    tenant.features.retail && "Retail POS",
    tenant.features.events && "Events",
    tenant.features.commerce && "E-commerce",
  ].filter(Boolean);
}
export async function snapshot(user: User, tenant: Tenant, native = false) {
  return transaction(tenant.id, async (q) => {
    const today = dayStart(), cutoff = new Date(+today - 61 * 86400000);
    const { role } = user,
      inventory =
        (tenant.features.retail || tenant.features.commerce) &&
        ["owner", "manager", "cashier", "floor", "packer"].includes(role);
    const sales =
      role === "owner"
        ? await q.sales({
            channel: { $in: salesChannels(tenant) },
            created_at: { $gte: cutoff },
          })
        : role === "cashier" && tenant.features.retail
          ? await q.sales({
              cashier_id: user.id,
              created_at: { $gte: today },
            })
          : [];
    const workspace = { ...tenant };
    if (role !== "owner" || user.event_id || (user.department || "all") !== "all" || "support" in user) {
      delete workspace.contract;
      delete workspace.monthly_fee;
      delete workspace.annual_discount;
      delete workspace.billing_cycle;
    }
    return {
      user,
      tenant: workspace,
      products: inventory
        ? await q.find("products", { catalog_kind: "retail" }, { sku: 1 })
        : [],
      sales,
      ...(native && role === "owner" && !user.agency && !user.event_id &&
          (user.department || "all") === "all" && !("support" in user) ? {
        reportDay: new Date(+today + 19800000).toISOString().slice(0, 10),
        lateCreditPayments: await q.olderCreditPayments(salesChannels(tenant), cutoff, today),
      } : {}),
      customers:
        inventory && ["owner", "manager", "cashier", "floor"].includes(role)
          ? await q.find("customers", { archived_at: null }, { name: 1 })
          : [],
      events:
        ["owner", "manager", "gate"].includes(role) && tenant.features.events
          ? await q.events(user.event_id)
          : [],
      orders:
        ["owner", "manager", "packer"].includes(role) &&
        tenant.features.commerce
          ? await q.orders()
          : [],
      staff: ["owner", "manager"].includes(role)
        ? await q.find(
            "staff",
            (user.department || "all") === "all"
              ? {disabled: {$ne:true}}
              : {
                  disabled: {$ne:true},
                  $or: [
                    { department: user.department || "all" },
                    { id: user.id },
                  ],
                },
            { name: 1 },
            "id name email role agency tenant_id department event_id last_login last_seen",
          )
        : [],
      holds:
        tenant.features.retail &&
        ["owner", "manager", "cashier", "floor"].includes(role)
          ? await q.find("holds")
          : [],
      attendance:
        tenant.features.events && ["owner", "manager"].includes(role)
          ? await q
              .find(
                "tickets",
                { used_at: { $ne: null } },
                { used_at: -1 },
                "gate used_at admit",
                2000,
              )
              .then((rows) =>
                rows.map((r) => ({
                  gate: r.gate,
                  time: r.used_at,
                  admit: r.admit,
                })),
              )
          : [],
      template: tenant.brand.template || [
        "Brand",
        "Items",
        "Tax summary",
        "QR code",
        "Footer",
      ],
      integrations: ["owner", "manager"].includes(role)
        ? await connections(tenant.id)
        : ["cashier", "floor"].includes(role)
          ? await connections(tenant.id).then((c) => ({
              Email: c.Email,
              WhatsApp: c.WhatsApp,
            }))
          : {},
      testCatalog: process.env.NODE_ENV === "test",
      itemReturns: true,
      sync: new Date().toISOString(),
    };
  });
}
async function publish(
  q: Query,
  t: string,
  kind: string,
  payload: any,
  receipt?: string,
) {
  await q.insert("outbox", {
    tenant_id: t,
    id: receipt
      ? await reservePdf(q, t, "receipt/" + receipt, kind, payload.to)
      : randomUUID(),
    kind: kind,
    payload: payload,
    created_at: new Date(),
    ...(kind === "Email" || kind === "WhatsApp"
      ? { state: await deliveryState(q, t, kind) }
      : {}),
  });
}
export async function perform(
  user: User,
  t: Tenant,
  kind: string,
  input: any,
  requestId: string,
  media?: Parameters<typeof storePoster>[1],
) {
  z.string().uuid().parse(requestId);
  // A replay must not expose a previous location map after a downgrade.
  if (kind === "putAway") {
    allow(user, ["owner", "manager", "floor"]);
    roleFeature(t, "retail");
  }
  if (kind === "sale" || kind === "checkin") {
    allow(user, kind === "sale" ? ["owner", "manager", "cashier", "floor"] : ["owner", "manager", "gate"]);
    roleFeature(t, kind === "sale" ? "retail" : "events");
  }
  // Resolve uploaded images once, outside the retriable Mongo transaction.
  let page: z.infer<typeof pageFields> | undefined;
  if (kind === "event") {
    allow(user, ["owner", "manager"]);
    roleFeature(t, "events");
    if (user.event_id) throw Error("Permission denied");
    if (input?.page !== undefined) {
      page = pageFields.parse(input.page);
      page.cover = await storePoster(page.cover, media);
      if (page.banner) page.banner = await storePoster(page.banner, media);
    }
  }
  return transaction(t.id, async (q) => {
    // Insert before mutating. Concurrent retries wait for the original transaction.
    const inserted = await q.insertOnce(
      "operations",
      { tenant_id: t.id, id: requestId },
      { actor: user.id, kind, result: {} },
    );
    if (!inserted.length) {
      const [old] = await q.find("operations", { id: requestId });
      if (old.actor !== user.id || old.kind !== kind)
        throw Error("Operation conflict");
      return old.result;
    }
    if (
      [
        "hold",
        "resume",
        "product",
        "receive",
        "refund",
        "returnItems",
      ].includes(kind)
    )
      roleFeature(t, "retail");
    const id = randomUUID();
    let result: any = { ok: true };
    switch (kind) {
      case "starter": {
        allow(user, ["owner"]);
        roleFeature(t, "retail");
        if (process.env.NODE_ENV !== "test")
          throw Error("Catalog replacement is for test stores only");
        if (input.confirm !== t.id) throw Error("Confirm the workspace first");
        await installCatalog(q, t.id);
        result = { count: 50 };
        break;
      }
      case "sale": {
        allow(user, ["owner", "manager", "cashier", "floor"]);
        roleFeature(t, "retail");
        const a = z
          .object({
            items: z.array(line).min(1).max(300),
            coupon: z.string().max(40).default(""),
            exchange: z.object({ id: text, reference: text }).optional(),
            payments: z.array(pay).min(1).max(5),
            customer_id: z.string().nullable().optional(),
            qr: z.boolean().default(true),
            address: z.string().trim().max(180).optional(),
            gstin: z.string().trim().toUpperCase().max(15).optional(),
            phone: z
              .string()
              .trim()
              .regex(/^\+?[0-9 ()-]{7,22}$/)
              .optional(),
            name: text.optional(),
            email: z.string().trim().email().max(250).optional(),
          })
          .parse(input);
        if (a.gstin && !validGstin(a.gstin))
          throw Error("Check the customer GSTIN format and check digit.");
        const products = await q.find<Product>(
          "products",
          {
            catalog_kind: "retail",
            id: { $in: a.items.map((l) => l.product_id) },
          },
          { id: 1 },
        );
        const amount = calculate(
          products,
          a.items,
          a.coupon,
          t.brand.couponCode
            ? { [t.brand.couponCode]: t.brand.couponPercent }
            : {},
        );
        if (
          a.payments.reduce((s, p) => s + p.amount, 0) !== amount.total ||
          new Set(a.payments.map((p) => p.method)).size !== a.payments.length
        )
          throw Error("Payments must equal the order total");
        for (const l of amount.items) {
          const p = products.find((p) => p.id === l.product_id)!;
          if (p.stock < l.qty) throw Error("Insufficient stock for " + p.name);
          await consume(q, t.id, p.id, l.qty, id);
          await q.stock(p.id, -l.qty);
        }
        let customer = a.customer_id
          ? (await q.find("customers", { id: a.customer_id }))[0]
          : null;
        if (a.customer_id && !customer) throw Error("Customer unavailable");
        if (a.phone) {
          const number = mobile(a.phone);
          if (!/^[1-9]\d{6,14}$/.test(number))
            throw Error("Check the mobile number");
          if (customer && mobile(customer.phone) !== number)
            throw Error("Check the selected customer");
          if (!customer) {
            [customer] = await q.find("customers", {
              phone: { $in: ["+" + number, number, a.phone] },
            });
            if (!customer)
              [customer] = await q.insert("customers", {
                tenant_id: t.id,
                id: randomUUID(),
                phone: "+" + number,
                name: a.name || "Member " + number.slice(-4),
                email: a.email || "",
              });
          }
        }
        if (customer?.archived_at)
          throw Error(
            "Customer archived. Restore the customer before checkout.",
          );
        const credit =
          a.payments.find((p) => p.method === "Store credit")?.amount || 0;
        if (credit && (!customer || customer.wallet < credit))
          throw Error("Insufficient customer credit");
        const details = {
          address: a.address,
          gstin: a.gstin,
          qr: a.qr,
          mobile: customer?.phone
            ? "******" + customer.phone.slice(-4)
            : undefined,
          balance: customer
            ? customer.points + Math.floor(amount.total / 100)
            : undefined,
        };
        const ref = await invoiceNumber(q, t.id);
        if (a.exchange) {
          allow(user, ["owner", "cashier"]);
          const [original] = await q.find("sales", {
            id: a.exchange.id,
            channel: "Retail POS",
            ...(user.role === "cashier" ? { cashier_id: user.id } : {}),
          });
          const note = original?.credits?.find(
            (c: any) => c.reference === a.exchange?.reference,
          );
          if (
            !note ||
            note.replacement ||
            (original.customer_id || null) !== (customer?.id || null)
          )
            throw Error("Select an unused credit note for the same customer");
          note.replacement = ref;
          await q.change(
            "sales",
            { id: original.id },
            { $set: { credits: original.credits } },
          );
          await audit(q, t.id, user.id, "exchange", note.reference);
        }
        await q.insert("sales", {
          replacementFor: a.exchange?.reference,
          tenant_id: t.id,
          id: id,
          reference: ref,
          customer_id: customer?.id || null,
          customer: customer?.name || "Walk-in customer",
          channel: "Retail POS",
          details,
          subtotal: amount.subtotal,
          discount: amount.discount,
          tax: amount.tax,
          total: amount.total,
          cashier: user.name,
          cashier_id: user.id,
          ...(connection().control ? {cashier_role:user.role,cashier_department:user.department || "all"} : {}),
          coupon: a.coupon.toUpperCase(),
          points: customer ? Math.floor(amount.total / 100) : 0,
          loyalty_claimed: !!customer,
          seller: { name: t.name, brand: t.brand },
        });
        for (const l of amount.items)
          await q.insert("sale_lines", {
            tenant_id: t.id,
            sale_id: id,
            product_id: l.product_id,
            qty: l.qty,
            name: l.name,
            hsn: l.hsn,
            unit: l.unit,
            category: l.category,
            scheme: l.scheme,
            price: l.price,
            regular: l.regular,
            coupon_discount: l.coupon_discount,
            tax: l.tax,
            discount: l.discount,
            tax_amount: l.tax_amount,
            total: l.total,
          });
        for (const p of a.payments)
          await q.insert("payments", {
            tenant_id: t.id,
            sale_id: id,
            method: p.method,
            ref: p.ref,
            amount: p.amount,
          });
        if (customer)
          await q.change(
            "customers",
            { id: customer.id },
            {
              $inc: { points: Math.floor(amount.total / 100), wallet: -credit },
            },
          );
        if ((await connections(t.id)).Accounting)
          await publish(q, t.id, "Accounting", {
            type: "sale.completed",
            id,
            ref,
            ...amount,
          });
        result = {
          id,
          reference: ref,
          customer_id: customer?.id,
          details,
          customer: customer?.name,
          token: seal({
            p: "receipt",
            t: t.id,
            id,
            exp: Date.now() + 365 * day,
          }),
        };
        break;
      }
      case "hold":
        allow(user, ["owner", "manager", "cashier", "floor"]);
        await q.insert("holds", {
          tenant_id: t.id,
          id: id,
          name: text.parse(input.name),
          items: z.array(line).min(1).parse(input.items),
        });
        break;
      case "resume": {
        allow(user, ["owner", "manager", "cashier", "floor"]);
        const [h] = await q.takeHold(text.parse(input.id));
        if (!h) throw Error("Cart was already resumed");
        result = h;
        break;
      }
      case "importProducts":
      case "product": {
        if (kind === "importProducts") {
          allow(user, ["owner", "manager"]);
          roleFeature(t, "retail");
        }
        allow(user, ["owner", "manager", "floor"]);
        if (user.role === "floor") {
          const price = z
            .number()
            .int()
            .nonnegative()
            .max(2147483647)
            .parse(input.price);
          const changed = await q.change(
            "products",
            { id: text.parse(input.id), catalog_kind: "retail" },
            [{ $set: { price, regular: { $max: ["$regular", price] } } }],
          );
          if (!changed.length) throw Error("Product unavailable");
          break;
        }
        const rows =
          kind === "importProducts"
            ? z
                .array(
                  z.object({
                    name: text,
                    sku: text,
                    barcode: text,
                    price: z.number().nonnegative(),
                    regular: z.number().nonnegative().optional(),
                    stock: z.number().nonnegative(),
                    category: text.default("General"),
                    hsn: z.string().trim().max(16).optional(),
                    symbology: z
                      .enum(["code128", "ean13", "upca"])
                      .default("code128"),
                    tax: z.number().min(0).max(100).default(0),
                    unit: z.enum(["ea", "kg"]).default("ea"),
                    reorder: z.number().nonnegative().default(0),
                  }),
                )
                .min(1)
                .max(500)
                .parse(input.rows)
                .map((r) => ({
                  ...r,
                  price: Math.round(r.price * 100),
                  regular: Math.round((r.regular ?? r.price) * 100),
                  tax: Math.round(r.tax * 100),
                }))
            : [input];
        for (const entry of rows) {
          const productId = kind === "importProducts" ? randomUUID() : id;
          const a = z
            .object({
              id: z.string().optional(),
              name: text,
              sku: text,
              barcode: text,
              symbology: z.enum(["ean13", "upca", "code128"]),
              category: text,
              hsn: z.string().trim().max(16).optional(),
              regular: z
                .number()
                .int()
                .nonnegative()
                .max(2147483647)
                .optional(),
              price: z.number().int().nonnegative().max(2147483647),
              stock: z.number().nonnegative(),
              reorder: z.number().nonnegative(),
              unit: z.enum(["ea", "kg"]),
              tax: z.number().int().min(0).max(10000),
              batch: z.string().default(""),
              expiry: z.string().nullable().optional(),
              promo: z
                .union([
                  z.object({ type: z.literal("bogo") }),
                  z.object({
                    type: z.literal("bundle"),
                    count: z.number().int().min(2),
                    price: z.number().int().nonnegative().max(2147483647),
                  }),
                  z.object({}).strict(),
                ])
                .default({}),
            })
            .parse(entry);
          if (a.regular != null && a.regular < a.price)
            throw Error("Regular price must cover the selling price");
          if (Math.round(a.stock * 1000) / 1000 !== a.stock)
            throw Error("Use up to three decimals for weight");
          if (a.unit === "ea" && !Number.isInteger(a.stock))
            throw Error("Unit stock must be a whole number");
          if (a.symbology !== "code128") {
            const size = a.symbology === "ean13" ? 13 : 12;
            const s = a.barcode;
            if (
              s.length !== size ||
              !/^[0-9]+$/.test(s) ||
              [...s]
                .reverse()
                .reduce((n, c, i) => n + Number(c) * (i % 2 ? 3 : 1), 0) % 10
            )
              throw Error("Barcode length or check digit is invalid");
          }
          const existing = a.id
            ? (
                await q.find("products", { id: a.id, catalog_kind: "retail" })
              )[0]
            : null;
          if (a.id && !existing) throw Error("Product unavailable");
          if (
            existing &&
            Number.isFinite(entry.previous_stock) &&
            Math.abs(existing.stock - entry.previous_stock) > 0.0001
          )
            throw Error("Stock changed. Reopen the product and try again.");
          await q.saveProduct("products", {
            tenant_id: t.id,
            id: a.id || productId,
            name: a.name,
            sku: a.sku,
            barcode: a.barcode,
            symbology: a.symbology,
            category: a.category,
            hsn: a.hsn ?? existing?.hsn,
            price: a.price,
            regular: a.regular ?? a.price,
            tax: a.tax,
            stock: a.stock,
            reorder: a.reorder,
            unit: a.unit,
            batch: a.batch,
            expiry: a.expiry || null,
            promo: a.promo,
          });
          const delta =
            Math.round((a.stock - (existing?.stock || 0)) * 1000) / 1000;
          if (delta > 0)
            await receive(
              q,
              t.id,
              a.id || productId,
              a.batch,
              a.expiry || null,
              delta,
            );
          if (delta < 0)
            await consume(q, t.id, a.id!, -delta, "adjustment/" + id, true);
          if (existing && existing.batch === a.batch)
            await q.change(
              "lots",
              { product_id: a.id, batch: a.batch || "OPEN" },
              { $set: { expiry: a.expiry || null } },
            );
        }
        break;
      }
      case "putAway": {
        const a = z.object({
          product_id: text, lot: text, location: text.max(60),
          from: text.max(60).optional(),
          quantity: z.number().positive().max(1000000),
        }).strict().parse(input);
        const [product] = await q.find("products", { id: a.product_id, catalog_kind: "retail" });
        const [lot] = await q.find("lots", { product_id: a.product_id, id: a.lot });
        if (!product || !lot || (product.unit === "ea" && !Number.isInteger(a.quantity)))
          throw Error("Invalid batch or quantity");
        const bins = a.from
          ? moveStock(lot.quantity, lot.bins || [], a.from, a.location, a.quantity)
          : allocate(lot.quantity, lot.bins, a.location, a.quantity);
        await q.change("lots", { id: lot.id }, { $set: { bins } });
        await q.insert("stock_movements",{tenant_id:t.id,id:randomUUID(),source:"putAway/"+requestId,
          actor:user.id,product_id:a.product_id,lot_id:lot.id,quantity:a.quantity,
          from:a.from||"",to:a.location.toUpperCase(),created_at:new Date()});
        result = { ...a, id: lot.id, bins };
        break;
      }
      case "receive": {
        allow(user, ["owner", "manager"]);
        const a = z
          .object({
            product_id: text,
            batch: text,
            expiry: z.string().nullable(),
            quantity: z.number().positive().max(1000000),
          })
          .parse(input);
        const [p] = await q.find("products", {
          id: a.product_id,
          catalog_kind: "retail",
        });
        if (!p || Math.round(a.quantity * 1000) / 1000 !== a.quantity ||
            (p.unit === "ea" && !Number.isInteger(a.quantity)))
          throw Error("Invalid item quantity");
        await receive(q, t.id, p.id, a.batch, a.expiry || null, a.quantity);
        await q.stock(p.id, a.quantity);
        break;
      }
      case "whatsappReceipt":
      case "emailReceipt": {
        allow(user, ["owner", "cashier", "manager", "floor"]);
        const channel = kind === "emailReceipt" ? "Email" : "WhatsApp";
        if (!(await connections(t.id))[channel])
          throw Error("Configure " + channel + " delivery first");
        const [s] = await q.sales({
          id: text.parse(input.id),
          channel: { $in: salesChannels(t) },
          created_at: { $gt: new Date(Date.now() - 60 * day) },
          ...(["cashier", "floor"].includes(user.role)
            ? { cashier_id: user.id }
            : {}),
        });
        if (!s) throw Error("Receipt unavailable");
        const token = seal({
          p: "receipt",
          t: t.id,
          id: s.id,
          exp: Date.now() + 365 * day,
        });
        await publish(
          q,
          t.id,
          channel,
          {
            to:
              channel === "Email"
                ? z.string().email().parse(input.to)
                : z
                    .string()
                    .regex(/^[1-9]\d{6,14}$/)
                    .parse(input.to),
            width: z
              .enum(["58mm", "80mm", "A4"])
              .default("A4")
              .parse(input.width),
            pdf: base() + "/api/public/receipt/" + token + "/pdf",
            filename: s.reference + ".pdf",
            subject: t.name + " receipt " + s.reference,
            message: invoiceMessage(
              t.name,
              s.reference,
              s.total,
              savings(s),
              s.status,
            ),
          },
          s.id,
        );
        break;
      }
      case "customer": {
        if (!t.features.retail && !t.features.commerce)
          throw Error("Feature disabled");
        allow(user, ["owner", "manager", "cashier", "floor"]);
        await q.insert("customers", {
          tenant_id: t.id,
          id: id,
          name: text.parse(input.name),
          phone:
            "+" +
            z
              .string()
              .regex(/^[1-9]\d{6,14}$/)
              .parse(
                mobile(
                  z
                    .string()
                    .regex(/^\+?[0-9 ()-]{7,22}$/)
                    .parse(input.phone),
                ),
              ),
          email: z
            .union([z.string().email(), z.literal("")])
            .parse(input.email || ""),
        });
        break;
      }
      case "newOrder": {
        allow(user, ["owner", "manager"]);
        roleFeature(t, "commerce");
        const items = z.array(line).min(1).parse(input.items);
        if (new Set(items.map((l) => l.product_id)).size !== items.length)
          throw Error("Duplicate order line");
        for (const l of items) {
          if (!Number.isInteger(l.qty)) throw Error("Pack whole units only");
          if (
            !(
              await q.find("products", {
                id: l.product_id,
                catalog_kind: "retail",
              })
            ).length
          )
            throw Error("Unknown product");
        }
        await q.insert("orders", {
          tenant_id: t.id,
          id: id,
          reference: "ORD-" + id.slice(0, 6).toUpperCase(),
          customer: text.parse(input.customer),
          address: text.parse(input.address),
          tracking: "TM" + id.slice(0, 8).toUpperCase(),
          items: items,
        });
        break;
      }
      case "pack": {
        allow(user, ["owner", "manager", "packer"]);
        roleFeature(t, "commerce");
        const [o] = await q.find("orders", {
          tracking: text.parse(input.tracking),
        });
        if (!o) throw Error("Shipping label not found");
        if (o.status === "Ready for dispatch")
          throw Error("Order is already packed");
        const [p] = await q.find("products", {
          $or: [
            { barcode: text.parse(input.code) },
            { sku: text.parse(input.code) },
          ],
        });
        const line = o.items.find((l: any) => l.product_id === p?.id);
        if (!line) throw Error("Wrong item for this order");
        if ((o.packed[p.id] || 0) >= line.qty)
          throw Error("Item quantity already verified");
        await q.find("products", { id: p.id });
        await consume(q, t.id, p.id, 1, "pack/" + o.id);
        await q.stock(p.id, -1);
        o.packed[p.id] = (o.packed[p.id] || 0) + 1;
        const done = o.items.every(
          (l: any) => o.packed[l.product_id] === l.qty,
        );
        await q.change(
          "orders",
          { id: o.id },
          {
            $set: {
              packed: o.packed,
              status: done ? "Ready for dispatch" : "Packing",
            },
          },
        );
        if (done)
          await publish(q, t.id, "Dispatch", {
            type: "order.packed",
            order: o.reference,
            tracking: o.tracking,
          });
        result = { done, order: o.reference };
        break;
      }
      case "deleteEvent":
      case "restoreEvent": {
        allow(user, ["owner", "manager"]);
        roleFeature(t, "events");
        const event_id = text.parse(input.event_id);
        if (user.event_id && user.event_id !== event_id)
          throw Error("Permission denied");
        const deleting = kind === "deleteEvent";
        const [event] = await q.change(
          "events",
          { id: event_id, deleted_at: deleting ? null : { $ne: null } },
          { $set: { deleted_at: deleting ? new Date() : null } },
        );
        if (!event) throw Error("Event unavailable");
        if (deleting)
          await q.change(
            "event_listings",
            { event_id },
            { $set: { published: false } },
          );
        result = { id: event_id };
        break;
      }
      case "event": {
        allow(user, ["owner", "manager"]);
        roleFeature(t, "events");
        const a = z
          .object({
            name: text,
            venue: text,
            starts_at: z.string().datetime(),
            ends_at: z.string().datetime(),
            tiers,
            questions,
            publish: z.boolean().default(false),
          })
          .parse(input);
        if (
          Date.parse(a.ends_at) <= Date.parse(a.starts_at) ||
          a.tiers.some((k) => k.group > k.capacity) ||
          new Set(a.tiers.map((k) => k.name.toLowerCase())).size !==
            a.tiers.length
        )
          throw Error("Check event dates, pass names and group sizes");
        await q.insert("events", {
          tenant_id: t.id,
          id: id,
          name: a.name,
          venue: a.venue,
          starts_at: a.starts_at,
          ends_at: a.ends_at,
          tiers: a.tiers,
          questions: a.questions,
        });
        if (a.publish || page) {
          if (a.publish && new Date(a.ends_at) <= new Date())
            throw Error("Choose a future end time to publish your event.");
          await q.publish({
            id,
            category: "Events",
            description: "",
            cover: "hall",
            ...page,
            published: a.publish,
          });
          await audit(q, t.id, user.id, "listing.updated", id);
        }
        result = { id };
        break;
      }
      case "issue": {
        allow(user, ["owner", "manager"]);
        roleFeature(t, "events");
        const [e] = await q.lockEvent(text.parse(input.event_id));
        if (!e || new Date(e.ends_at).getTime() <= Date.now())
          throw Error("Event has ended");
        if (user.event_id && user.event_id !== e.id)
          throw Error("Permission denied");
        const holder = z
          .string()
          .trim()
          .max(100)
          .default("")
          .parse(input.holder);
        const answers = validateAnswers(e.questions, input.answers);
        const tier = e.tiers.find((r: any) => r.name === input.tier);
        if (!tier) throw Error("Select a pass");
        const [count] = await q.capacity(e.id, tier.name, false);
        const [held] = await q.capacity(e.id, tier.name, true);
        if (count.n + held.n + tier.group > tier.capacity)
          throw Error("Pass capacity reached");
        const token = seal({
          p: "entry",
          t: t.id,
          id,
          exp: new Date(e.ends_at).getTime(),
        });
        const code = newCode();
        const channel = z
          .enum(["Download", "Email", "SMS", "WhatsApp"])
          .parse(input.delivery || "Download");
        const direct = input.direct === true;
        if (
          direct &&
          (input.confirmed !== true ||
            input.draft ||
            !["Email", "WhatsApp"].includes(channel))
        )
          throw Error("Confirm the PDF delivery first");
        if (channel === "SMS" && !(await connections(t.id))[channel])
          throw Error("Delivery provider is not configured");
        const recipient =
          channel === "Download"
            ? ""
            : channel === "Email"
              ? z.string().email().parse(input.to)
              : z
                  .string()
                  .regex(/^\+[1-9]\d{6,14}$/)
                  .parse(input.to);
        await q.insert("tickets", {
          tenant_id: t.id,
          event_id: e.id,
          id: id,
          tier: tier.name,
          admit: tier.group,
          holder,
          answers,
          recipient,
          ...codeFields(code),
          issued_at: new Date(),
          issued_by: user.name,
          payment: input.payment || "Complimentary",
          digest: digest(token),
        });
        if (channel === "Email" || channel === "WhatsApp")
          await stageTicket(
            q,
            t.id,
            id,
            channel,
            recipient,
            direct
              ? await deliveryState(q, t.id, channel)
              : input.draft
                ? "draft"
                : "waiting",
          );
        if (direct) await audit(q, t.id, user.id, "ticket.send", id);
        if (channel === "SMS")
          await publish(q, t.id, channel, {
            to: recipient,
            subject: e.name + " ticket",
            message:
              e.name + " · " + tier.name + " · " + base() + "/pass/" + token,
          });
        const method = z
          .enum(["Complimentary", "Cash", "Card", "UPI", "Wallet"])
          .parse(input.payment || "Complimentary");
        if (method !== "Complimentary" && tier.price > 0) {
          const product = "pass-" + digest(e.id + "/" + tier.name).slice(0, 20),
            name = e.name + " · " + tier.name,
            ref = await invoiceNumber(q, t.id);
          await q.ensureTicketProduct("products", {
            tenant_id: t.id,
            id: product,
            name: name,
            sku: product,
            barcode: product,
            symbology: "code128",
            category: "Event pass",
            price: tier.price,
            stock: 0,
            reorder: 0,
            catalog_kind: "ticket",
          });
          await q.insert("sales", {
            tenant_id: t.id,
            id: id,
            reference: ref,
            customer: holder || recipient || "Event attendee",
            channel: "Events",
            subtotal: tier.price,
            discount: 0,
            tax: 0,
            total: tier.price,
          cashier: user.name,
          ...(connection().control ? {cashier_id:user.id,cashier_role:user.role,cashier_department:user.department || "all"} : {}),
          seller: { name: t.name, brand: t.brand },
          });
          await q.insert("sale_lines", {
            tenant_id: t.id,
            sale_id: id,
            product_id: product,
            qty: 1,
            name: name,
            price: tier.price,
            tax: 0,
            discount: 0,
            tax_amount: 0,
            total: tier.price,
          });
          await q.insert("payments", {
            tenant_id: t.id,
            sale_id: id,
            method: method,
            amount: tier.price,
          });
          if ((await connections(t.id)).Accounting)
            await publish(q, t.id, "Accounting", {
              type: "ticket.sale",
              id,
              ref,
              total: tier.price,
            });
        }
        result = {
          token,
          id,
          number: code,
          ...(direct ? { queued: true } : {}),
          tier: tier.name,
          admit: tier.group,
        };
        break;
      }
      case "checkin": {
        allow(user, ["owner", "manager", "gate"]);
        roleFeature(t, "events");
        result = await scanTicket(q, t.id, user.event_id, input, true, user);
        break;
      }
      case "staff": {
        allow(user, ["owner", "manager"]);
        const role = z
          .enum(["owner", "manager", "cashier", "gate", "packer", "floor"])
          .parse(input.role);
        const department =
          user.department && user.department !== "all"
            ? user.department
            : z
                .enum(["all", "grocery", "events", "business"])
                .default("all")
                .parse(input.department);
        const required = (
          {
            gate: "events",
            cashier: "grocery",
            floor: "grocery",
            packer: "business",
          } as Record<string, string>
        )[role];
        if (required && department !== "all" && department !== required)
          throw Error("Choose the " + required + " workspace for this role");
        if (user.role === "manager" && ["owner", "manager"].includes(role))
          throw Error("Permission denied");
        await q.insert("staff", {
          tenant_id: t.id,
          id: id,
          email: z.string().email().parse(input.email).toLowerCase(),
          password: await hashPassword(
            z.string().min(12).max(128).parse(input.password),
          ),
          name: text.parse(input.name),
          role: role,
          department: department,
        });
        break;
      }
      case "debitNote": {
        allow(user, ["owner"]);
        roleFeature(t, "retail");
        const a = z
          .object({
            id: text,
            product_id: text,
            taxable: z.number().int().positive().max(100000000),
            amount: z.number().int(),
            confirmed: z.literal(true),
            revision: z.number().int().nonnegative(),
            reason: z.string().trim().min(3).max(150),
          })
          .parse(input);
        const [s] = await q.sales({ id: a.id, channel: "Retail POS" });
        if (
          !s ||
          s.status === "Refunded" ||
          (s.debits?.length || 0) !== a.revision
        )
          throw Error("Reopen the receipt and review existing notes");
        const item = remaining(s).find(
          (l) => l.product_id === a.product_id && l.qty > 0,
        );
        if (!item) throw Error("Check the original invoice item");
        const amounts = debitAmount(a.taxable, item.tax);
        if (a.amount !== amounts.total) throw Error("Review the debit amount");
        const note = {
          ...amounts,
          reference: "DN-" + s.reference + "-" + (a.revision + 1),
          product_id: a.product_id,
          created_at: new Date().toISOString(),
          reason: a.reason,
        };
        await q.change(
          "sales",
          { id: a.id },
          { $set: { debits: [...(s.debits || []), note] } },
        );
        result = note;
        break;
      }
      case "refund":
      case "returnItems": {
        allow(user, ["owner", "cashier"]);
        const [s] = await q.sales({
          id: text.parse(input.id),
          channel: "Retail POS",
          ...(user.role === "cashier" ? { cashier_id: user.id } : {}),
        });
        if (!s || s.status === "Refunded")
          throw Error("Sale unavailable for register refund");
        const prior = s.credits || [];
        if (kind === "returnItems") {
          if (input.confirmed !== true || input.revision !== prior.length)
            throw Error("Reopen the receipt and confirm the current refund");
        } else if (prior.length)
          throw Error("Reopen the receipt and review the remaining quantities");
        const selected =
          kind === "refund"
            ? remaining(s).filter((l) => l.qty > 0)
            : z.array(line).min(1).max(300).parse(input.items);
        const { full, ...credit } = quoteReturn(s, selected);
        if (kind === "returnItems" && input.amount !== credit.total)
          throw Error("Review the refund amount again");
        await restore(q, t.id, s, credit.items);
        const wallet =
          credit.payments.find((p) => p.method === "Store credit")?.amount || 0;
        if (s.customer_id && (wallet || credit.points)) {
          const [member] = await q.change("customers", { id: s.customer_id }, [
            {
              $set: {
                wallet: { $add: ["$wallet", wallet] },
                points: {
                  $max: [0, { $subtract: ["$points", credit.points] }],
                },
              },
            },
          ]);
          if (!member) throw Error("Customer unavailable");
        } else if (wallet) throw Error("Store credit requires a customer");
        const note = {
          ...credit,
          ...(connection().control ? {processed_by:user.id,processed_name:user.name} : {}),
          reference: "CN-" + s.reference + "-" + (prior.length + 1),
          created_at: new Date().toISOString(),
        };
        const status = full ? "Refunded" : "Partially refunded";
        await q.change(
          "sales",
          { id: s.id },
          {
            $set: { status, credits: [...prior, note] },
            $inc: { refundTotal: note.total },
          },
        );
        await q.change(
          "returns",
          { sale_id: s.id },
          { $set: { state: status }, $setOnInsert: { created_at: new Date() } },
          true,
        );
        await audit(q, t.id, user.id, "creditNote", note.reference);
        result = { ...note, status };
        break;
      }
      default:
        throw Error("Unknown operation");
    }
    await audit(q, t.id, user.id, kind, result.id || input.id || id);
    await q.change(
      "operations",
      { id: requestId },
      { $set: { result: result } },
    );
    return result;
  });
}
