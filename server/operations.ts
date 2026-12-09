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
import { open, seal, digest, hashPassword } from "./crypto";
import { connections } from "./integrations";
import { receive, consume, restore } from "./stock";
const text = z.string().trim().min(1).max(250);
const line = z.object({
  product_id: text,
  qty: z.number().positive().max(100000),
});
const pay = z.object({
  method: z.enum(["Cash", "Card", "UPI", "Wallet", "Store credit"]),
  amount: z.number().int().nonnegative().max(100000000),
});
const tiers = z
  .array(
    z.object({
      name: text,
      price: z.number().int().nonnegative(),
      capacity: z.number().int().positive(),
      group: z.number().int().positive().max(1000),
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
export async function readSales(q: Query, condition: string, args: any[] = []) {
  return q(
    `SELECT s.*,coalesce((select jsonb_agg(to_jsonb(l)-'tenant_id'-'sale_id') from sale_lines l where l.sale_id=s.id and l.tenant_id=s.tenant_id),'[]') items,
 coalesce((select jsonb_agg(jsonb_build_object('method',p.method,'amount',p.amount)) from payments p where p.sale_id=s.id and p.tenant_id=s.tenant_id),'[]') payments FROM sales s WHERE ${condition} ORDER BY s.created_at DESC`,
    args,
  );
}
export function salesChannels(tenant: Tenant) {
  return [
    tenant.features.retail && "Retail POS",
    tenant.features.events && "Events",
    tenant.features.commerce && "E-commerce",
  ].filter(Boolean);
}
export async function snapshot(user: User, tenant: Tenant) {
  return transaction(tenant.id, async (q) => {
    const { role } = user,
      inventory =
        (tenant.features.retail || tenant.features.commerce) &&
        ["owner", "manager", "cashier", "floor", "packer"].includes(role);
    const sales =
      role === "owner"
        ? await readSales(
            q,
            "channel=any($1::text[]) AND created_at>=CURRENT_DATE - interval '61 days'",
            [salesChannels(tenant)],
          )
        : role === "cashier" && tenant.features.retail
          ? await readSales(q, "cashier=$1 AND created_at>=CURRENT_DATE", [
              user.name,
            ])
          : [];
    return {
      user,
      tenant,
      products: inventory
        ? await q(
            "select * from products where catalog_kind='retail' order by sku",
          )
        : [],
      sales,
      customers:
        inventory && ["owner", "manager", "cashier", "floor"].includes(role)
          ? await q("select * from customers order by name")
          : [],
      events:
        ["owner", "manager", "gate"].includes(role) && tenant.features.events
          ? await q(
              "select e.*,coalesce(sum(t.admit),0)::int issued,coalesce(sum(t.admit) filter(where t.used_at is not null),0)::int admitted from events e left join tickets t on t.event_id=e.id and t.tenant_id=e.tenant_id group by e.tenant_id,e.id order by starts_at desc",
            )
          : [],
      orders:
        ["owner", "manager", "packer"].includes(role) &&
        tenant.features.commerce
          ? await q(
              "select o.*,coalesce(g.state,'unpaid') payment_state from orders o left join gateway_sessions g on g.order_id=o.id and g.tenant_id=o.tenant_id order by o.created_at desc,o.reference desc",
            )
          : [],
      staff: ["owner", "manager"].includes(role)
        ? await q(
            "select id,name,email,role,agency,tenant_id,department from staff where $1='all' or department=$1 or id=$2 order by name",
            [user.department || "all", user.id],
          )
        : [],
      holds:
        tenant.features.retail &&
        ["owner", "manager", "cashier", "floor"].includes(role)
          ? await q("select id,name,items from holds")
          : [],
      attendance:
        tenant.features.events && ["owner", "manager"].includes(role)
          ? await q(
              "select gate,used_at time,admit from tickets where used_at is not null order by used_at desc limit 2000",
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
        ? connections(tenant.id)
        : {},
      sync: new Date().toISOString(),
    };
  });
}
async function publish(q: Query, t: string, kind: string, payload: any) {
  await q("insert into outbox(tenant_id,id,kind,payload) values($1,$2,$3,$4)", [
    t,
    randomUUID(),
    kind,
    JSON.stringify(payload),
  ]);
}
export async function perform(
  user: User,
  t: Tenant,
  kind: string,
  input: any,
  requestId: string,
) {
  z.string().uuid().parse(requestId);
  return transaction(t.id, async (q) => {
    // Insert before mutating. Concurrent retries wait for the original transaction.
    const inserted = await q(
      "insert into operations values($1,$2,$3,$4,$5) on conflict do nothing returning id",
      [t.id, requestId, user.id, kind, "{}"],
    );
    if (!inserted.length) {
      const [old] = await q("select * from operations where id=$1", [
        requestId,
      ]);
      if (old.actor !== user.id || old.kind !== kind)
        throw Error("Operation conflict");
      return old.result;
    }
    if (["hold", "resume", "product", "receive", "refund"].includes(kind))
      roleFeature(t, "retail");
    const id = randomUUID();
    let result: any = { ok: true };
    switch (kind) {
      case "sale": {
        allow(user, ["owner", "manager", "cashier", "floor"]);
        roleFeature(t, "retail");
        const a = z
          .object({
            items: z.array(line).min(1).max(300),
            coupon: z.string().max(40).default(""),
            payments: z.array(pay).min(1).max(5),
            customer_id: z.string().nullable().optional(),
          })
          .parse(input);
        const products = await q<Product>(
          "select * from products where catalog_kind='retail' and id=any($1::text[]) order by id for update",
          [a.items.map((l) => l.product_id)],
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
          await q("update products set stock=stock-$1 where id=$2", [
            l.qty,
            p.id,
          ]);
        }
        const customer = a.customer_id
          ? (
              await q("select * from customers where id=$1 for update", [
                a.customer_id,
              ])
            )[0]
          : null;
        if (a.customer_id && !customer) throw Error("Customer unavailable");
        const credit =
          a.payments.find((p) => p.method === "Store credit")?.amount || 0;
        if (credit && (!customer || customer.wallet < credit))
          throw Error("Insufficient customer credit");
        const ref = await invoiceNumber(q, t.id);
        await q(
          "insert into sales(tenant_id,id,reference,customer_id,customer,channel,subtotal,discount,tax,total,cashier,loyalty_claimed,seller) values($1,$2,$3,$4,$5,'Retail POS',$6,$7,$8,$9,$10,$11,$12)",
          [
            t.id,
            id,
            ref,
            customer?.id || null,
            customer?.name || "Walk-in customer",
            amount.subtotal,
            amount.discount,
            amount.tax,
            amount.total,
            user.name,
            !!customer,
            JSON.stringify({ name: t.name, brand: t.brand }),
          ],
        );
        for (const l of amount.items)
          await q(
            "insert into sale_lines values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
            [
              t.id,
              id,
              l.product_id,
              l.qty,
              l.name,
              l.price,
              l.tax,
              l.discount,
              l.tax_amount,
              l.total,
            ],
          );
        for (const p of a.payments)
          await q("insert into payments values($1,$2,$3,$4)", [
            t.id,
            id,
            p.method,
            p.amount,
          ]);
        if (customer)
          await q(
            "update customers set points=points+$1,wallet=wallet-$2 where id=$3",
            [Math.floor(amount.total / 100), credit, customer.id],
          );
        if (connections(t.id).Accounting)
          await publish(q, t.id, "Accounting", {
            type: "sale.completed",
            id,
            ref,
            ...amount,
          });
        result = {
          id,
          reference: ref,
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
        await q("insert into holds values($1,$2,$3,$4)", [
          t.id,
          id,
          text.parse(input.name),
          JSON.stringify(z.array(line).min(1).parse(input.items)),
        ]);
        break;
      case "resume": {
        allow(user, ["owner", "manager", "cashier", "floor"]);
        const [h] = await q("delete from holds where id=$1 returning *", [
          text.parse(input.id),
        ]);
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
          const changed = await q(
            "update products set price=$1 where id=$2 returning id",
            [
              z.number().int().nonnegative().parse(input.price),
              text.parse(input.id),
            ],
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
                    stock: z.number().nonnegative(),
                    category: text.default("General"),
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
              price: z.number().int().nonnegative(),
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
                    price: z.number().int().nonnegative(),
                  }),
                  z.object({}).strict(),
                ])
                .default({}),
            })
            .parse(entry);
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
                await q("select * from products where id=$1 for update", [a.id])
              )[0]
            : null;
          if (a.id && !existing) throw Error("Product unavailable");
          if (
            existing &&
            Number.isFinite(entry.previous_stock) &&
            Math.abs(existing.stock - entry.previous_stock) > 0.0001
          )
            throw Error("Stock changed. Reopen the product and try again.");
          await q(
            "insert into products(tenant_id,id,name,sku,barcode,symbology,category,price,tax,stock,reorder,unit,batch,expiry,promo) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) on conflict(tenant_id,id) do update set name=excluded.name,sku=excluded.sku,barcode=excluded.barcode,symbology=excluded.symbology,category=excluded.category,price=excluded.price,tax=excluded.tax,stock=excluded.stock,reorder=excluded.reorder,unit=excluded.unit,batch=excluded.batch,expiry=excluded.expiry,promo=excluded.promo",
            [
              t.id,
              a.id || productId,
              a.name,
              a.sku,
              a.barcode,
              a.symbology,
              a.category,
              a.price,
              a.tax,
              a.stock,
              a.reorder,
              a.unit,
              a.batch,
              a.expiry || null,
              JSON.stringify(a.promo),
            ],
          );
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
            await q(
              "update lots set expiry=$1 where product_id=$2 and batch=$3",
              [a.expiry || null, a.id, a.batch || "OPEN"],
            );
        }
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
        const [p] = await q("select * from products where id=$1 for update", [
          a.product_id,
        ]);
        if (!p || (p.unit === "ea" && !Number.isInteger(a.quantity)))
          throw Error("Invalid item quantity");
        await receive(q, t.id, p.id, a.batch, a.expiry || null, a.quantity);
        await q("update products set stock=stock+$1 where id=$2", [
          a.quantity,
          p.id,
        ]);
        break;
      }
      case "emailReceipt": {
        allow(user, ["owner", "cashier"]);
        if (!connections(t.id).Email)
          throw Error("Configure email delivery first");
        const [s] = await q("select id,reference from sales where id=$1", [
          text.parse(input.id),
        ]);
        if (!s) throw Error("Receipt unavailable");
        const token = seal({
          p: "receipt",
          t: t.id,
          id: s.id,
          exp: Date.now() + 365 * day,
        });
        await publish(q, t.id, "Email", {
          to: z.string().email().parse(input.to),
          subject: t.name + " receipt " + s.reference,
          message: "Your itemized receipt: " + base() + "/r/" + token,
        });
        break;
      }
      case "customer": {
        allow(user, ["owner", "manager", "cashier", "floor"]);
        await q(
          "insert into customers(tenant_id,id,name,phone,email) values($1,$2,$3,$4,$5)",
          [
            t.id,
            id,
            text.parse(input.name),
            z
              .string()
              .regex(/^\+?[0-9 ()-]{7,22}$/)
              .parse(input.phone),
            z
              .union([z.string().email(), z.literal("")])
              .parse(input.email || ""),
          ],
        );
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
            !(await q("select id from products where id=$1", [l.product_id]))
              .length
          )
            throw Error("Unknown product");
        }
        await q(
          "insert into orders(tenant_id,id,reference,customer,address,tracking,items) values($1,$2,$3,$4,$5,$6,$7)",
          [
            t.id,
            id,
            "ORD-" + id.slice(0, 6).toUpperCase(),
            text.parse(input.customer),
            text.parse(input.address),
            "TM" + id.slice(0, 8).toUpperCase(),
            JSON.stringify(items),
          ],
        );
        break;
      }
      case "pack": {
        allow(user, ["owner", "manager", "packer"]);
        roleFeature(t, "commerce");
        const [o] = await q(
          "select * from orders where tracking=$1 for update",
          [text.parse(input.tracking)],
        );
        if (!o) throw Error("Shipping label not found");
        if (o.status === "Ready for dispatch")
          throw Error("Order is already packed");
        const [p] = await q(
          "select id from products where barcode=$1 or sku=$1",
          [text.parse(input.code)],
        );
        const line = o.items.find((l: any) => l.product_id === p?.id);
        if (!line) throw Error("Wrong item for this order");
        if ((o.packed[p.id] || 0) >= line.qty)
          throw Error("Item quantity already verified");
        await q("select id from products where id=$1 for update", [p.id]);
        await consume(q, t.id, p.id, 1, "pack/" + o.id);
        await q("update products set stock=stock-1 where id=$1", [p.id]);
        o.packed[p.id] = (o.packed[p.id] || 0) + 1;
        const done = o.items.every(
          (l: any) => o.packed[l.product_id] === l.qty,
        );
        await q("update orders set packed=$1,status=$2 where id=$3", [
          JSON.stringify(o.packed),
          done ? "Ready for dispatch" : "Packing",
          o.id,
        ]);
        if (done)
          await publish(q, t.id, "Dispatch", {
            type: "order.packed",
            order: o.reference,
            tracking: o.tracking,
          });
        result = { done, order: o.reference };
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
          })
          .parse(input);
        if (
          a.ends_at <= a.starts_at ||
          new Set(a.tiers.map((k) => k.name)).size !== a.tiers.length
        )
          throw Error("Check event dates and pass names");
        await q("insert into events values($1,$2,$3,$4,$5,$6,$7)", [
          t.id,
          id,
          a.name,
          a.venue,
          a.starts_at,
          a.ends_at,
          JSON.stringify(a.tiers),
        ]);
        break;
      }
      case "issue": {
        allow(user, ["owner", "manager"]);
        roleFeature(t, "events");
        const [e] = await q("select * from events where id=$1 for update", [
          text.parse(input.event_id),
        ]);
        if (!e || new Date(e.ends_at).getTime() <= Date.now())
          throw Error("Event has ended");
        const tier = e.tiers.find((r: any) => r.name === input.tier);
        if (!tier) throw Error("Select a pass");
        const [count] = await q(
          "select coalesce(sum(admit),0)::int n from tickets where event_id=$1 and tier=$2",
          [e.id, tier.name],
        );
        const [held] = await q(
          "select coalesce(sum(quantity*admit),0)::int n from bookings where event_id=$1 and tier=$2 and state='reserved' and (provider='stripe' or expires_at>now())",
          [e.id, tier.name],
        );
        if (count.n + held.n + tier.group > tier.capacity)
          throw Error("Pass capacity reached");
        const token = seal({
          p: "entry",
          t: t.id,
          id,
          exp: new Date(e.ends_at).getTime(),
        });
        const channel = z
          .enum(["Download", "Email", "SMS", "WhatsApp"])
          .parse(input.delivery || "Download");
        if (channel !== "Download" && !connections(t.id)[channel])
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
        await q(
          "insert into tickets(tenant_id,event_id,id,tier,admit,recipient,digest) values($1,$2,$3,$4,$5,$6,$7)",
          [t.id, e.id, id, tier.name, tier.group, recipient, digest(token)],
        );
        if (channel !== "Download")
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
          await q(
            "insert into products(tenant_id,id,name,sku,barcode,symbology,category,price,stock,reorder,catalog_kind) values($1,$2,$3,$2,$2,'code128','Event pass',$4,0,0,'ticket') on conflict(tenant_id,id) do nothing",
            [t.id, product, name, tier.price],
          );
          await q(
            "insert into sales(tenant_id,id,reference,customer,channel,subtotal,discount,tax,total,cashier,seller) values($1,$2,$3,$4,'Events',$5,0,0,$5,$6,$7)",
            [
              t.id,
              id,
              ref,
              recipient || "Event attendee",
              tier.price,
              user.name,
              JSON.stringify({ name: t.name, brand: t.brand }),
            ],
          );
          await q("insert into sale_lines values($1,$2,$3,1,$4,$5,0,0,0,$5)", [
            t.id,
            id,
            product,
            name,
            tier.price,
          ]);
          await q("insert into payments values($1,$2,$3,$4)", [
            t.id,
            id,
            method,
            tier.price,
          ]);
          if (connections(t.id).Accounting)
            await publish(q, t.id, "Accounting", {
              type: "ticket.sale",
              id,
              ref,
              total: tier.price,
            });
        }
        result = { token, tier: tier.name, admit: tier.group };
        break;
      }
      case "checkin": {
        allow(user, ["owner", "manager", "gate"]);
        roleFeature(t, "events");
        let v;
        try {
          v = open(textToken(input.token), "entry");
        } catch {
          result = { status: "invalid" };
          break;
        }
        if (v.t !== t.id) {
          result = { status: "invalid" };
          break;
        }
        const [pass] = await q(
          "select t.*,e.starts_at,e.ends_at from tickets t join events e on e.id=t.event_id and e.tenant_id=t.tenant_id where t.id=$1 and t.digest=$2 for update of t",
          [v.id, digest(input.token)],
        );
        if (
          !pass ||
          new Date(pass.starts_at).getTime() > Date.now() ||
          (input.event_id && pass.event_id !== input.event_id)
        ) {
          result = { status: "invalid" };
          break;
        }
        if (pass.used_at) {
          result = { status: "duplicate", time: pass.used_at, gate: pass.gate };
          break;
        }
        await q("update tickets set used_at=now(),gate=$1 where id=$2", [
          text.parse(input.gate),
          v.id,
        ]);
        result = {
          status: "valid",
          ...(pass.holder ? { holder: pass.holder } : {}),
          tier: pass.tier,
          admit: pass.admit,
        };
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
        await q(
          "insert into staff(tenant_id,id,email,password,name,role,department) values($1,$2,$3,$4,$5,$6,$7)",
          [
            t.id,
            id,
            z.string().email().parse(input.email).toLowerCase(),
            await hashPassword(
              z.string().min(12).max(128).parse(input.password),
            ),
            text.parse(input.name),
            role,
            department,
          ],
        );
        break;
      }
      case "refund": {
        allow(user, ["owner", "cashier"]);
        const [s] = await q("select * from sales where id=$1 for update", [
          text.parse(input.id),
        ]);
        if (!s || s.status === "Refunded" || s.channel !== "Retail POS")
          throw Error("Sale unavailable for register refund");
        const movements = await restore(q, s.id);
        for (const l of await q(
          "select * from sale_lines where sale_id=$1 order by product_id",
          [s.id],
        )) {
          await q("update products set stock=stock+$1 where id=$2", [
            l.qty,
            l.product_id,
          ]);
          if (!movements)
            await receive(
              q,
              t.id,
              l.product_id,
              "RETURN-" + s.reference,
              null,
              l.qty,
            );
        }
        if (s.customer_id) {
          const [credit] = await q(
            "select amount from payments where sale_id=$1 and method='Store credit'",
            [s.id],
          );
          await q(
            "update customers set wallet=wallet+$1,points=greatest(0,points-$2) where id=$3",
            [
              credit?.amount || 0,
              s.loyalty_claimed ? Math.floor(s.total / 100) : 0,
              s.customer_id,
            ],
          );
        }
        await q("update sales set status='Refunded' where id=$1", [s.id]);
        await q("update returns set state='Refunded' where sale_id=$1", [s.id]);
        break;
      }
      default:
        throw Error("Unknown operation");
    }
    await audit(q, t.id, user.id, kind, result.id || input.id || id);
    await q("update operations set result=$1 where id=$2", [
      JSON.stringify(result),
      requestId,
    ]);
    return result;
  });
}
function textToken(v: any) {
  return z.string().min(20).max(3000).parse(v);
}
