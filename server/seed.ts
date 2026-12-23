import { query, transaction } from "./db";
import type { Query } from "./db";
import { hashPassword } from "./crypto";
import { randomBytes } from "node:crypto";
import { calculate, type Product } from "../shared/model";
export const demo =
  process.env.NODE_ENV === "test" && process.env.DEMO_MODE === "true";
const brand = {
  footer: "Thank you for shopping local.",
  primary: "#FFDA24",
  secondary: "#101114",
  address: "",
  currency: "INR",
  taxSystem: "GST (intra-state)",
  taxId: "",
  template: ["Brand", "Items", "Tax summary", "QR code", "Footer"],
};
export async function createTenant(
  q: Query,
  id: string,
  name: string,
  slug: string,
  owner: string,
  email: string,
  password: string,
  agency = false,
) {
  await q.insert("tenants", { id: id, name: name, slug: slug, brand: brand });
  await q.insert("staff", {
    tenant_id: id,
    id: "owner",
    name: owner,
    email: email.toLowerCase(),
    password: await hashPassword(password),
    role: "owner",
    agency: agency,
    ...(agency ? { platform_role: "SUPER_ADMIN" } : {}),
  });
}
const goods = [
  ["House Blend Coffee", "coffee", "Pantry", 1850, 12],
  ["Sourdough Loaf", "bread", "Bakery", 850, 6],
  ["Organic Oat Milk", "milk", "Dairy", 650, 4],
  ["Hass Avocado", "avocado", "Produce", 425, 40],
  ["Wildflower Honey", "honey", "Pantry", 1425, 56],
  ["Valencia Oranges", "oranges", "Produce", 575, 62],
  ["Extra Virgin Olive Oil", "olive", "Pantry", 2490, 27],
  ["Pink Lady Apples", "apples", "Produce", 450, 98],
  ["Jasmine Green Tea", "tea", "Pantry", 1280, 35],
  ["Dark Chocolate", "chocolate", "Pantry", 780, 8],
] as const;
const names = [
  "Olivia Bennett",
  "James Carter",
  "Mia Wilson",
  "Noah Patel",
  "Amelia Brooks",
  "Ethan Reed",
  "Sofia Chen",
  "Liam Parker",
  "Chloe Davis",
  "Lucas Martin",
  "Isla Green",
  "Theo Adams",
  "Nora Ellis",
  "Leo Hughes",
  "Ella Lewis",
  "Ben Walker",
  "Ivy Ross",
  "Max Young",
  "Ava Stone",
  "Owen Ford",
  "Maya Shaw",
  "Zoe Clark",
  "Finn Moore",
  "Lily Bell",
];
const day = 86400000;
export const ean = (s: string) =>
  s +
  ((10 -
    ([...s].reduce((n, c, i) => n + Number(c) * (i % 2 ? 3 : 1), 0) % 10)) %
    10);
export async function needsSetup(q: Query = query) {
  return (
    process.env.NODE_ENV !== "production" &&
    !!process.env.SETUP_TOKEN &&
    !demo &&
    !(await q.find("tenants", {}, {}, "id", 1)).length
  );
}

export async function seed() {
  if ((await query.find("tenants", {}, {}, "id", 1)).length) return;
  if (!demo && process.env.SETUP_TOKEN) {
    if (process.env.SETUP_TOKEN.length < 32)
      throw Error("Generate a random SETUP_TOKEN of at least 32 characters");
    if (process.env.ADMIN_EMAIL || process.env.ADMIN_PASSWORD)
      throw Error("Choose either SETUP_TOKEN or the owner credentials");
    return;
  }
  if (
    !demo &&
    (!process.env.ADMIN_EMAIL ||
      !process.env.ADMIN_PASSWORD ||
      process.env.ADMIN_PASSWORD.length < 12)
  )
    throw Error("Set ADMIN_EMAIL and ADMIN_PASSWORD (12+ characters)");
  await transaction(null, async (q) => {
    await createTenant(
      q,
      "maple",
      demo ? "Maple & Main" : "My workspace",
      demo ? "maple-main" : "workspace",
      demo ? "Alex Morgan" : "Administrator",
      process.env.ADMIN_EMAIL || "owner@tillmark.local",
      process.env.ADMIN_PASSWORD || randomBytes(24).toString("hex"),
      true,
    );
    if (!demo) return;
    for (const [i, g] of goods.entries()) {
      await q.insert("products", {
        tenant_id: "maple",
        id: "p" + i,
        name: g[0],
        sku: "MM-" + (1001 + i),
        barcode: ean("08400000" + String(i + 1).padStart(4, "0")),
        symbology: "ean13",
        category: g[2],
        price: g[3],
        tax: i === 0 || i === 8 || i === 9 ? 825 : 0,
        stock: g[4],
        reorder: 15,
        unit: i === 5 || i === 7 ? "kg" : "ea",
        image: "/products/" + g[1] + ".jpg",
        batch: "LOT-" + (2401 + i),
        expiry: new Date(Date.now() + (10 + i * 3) * day)
          .toISOString()
          .slice(0, 10),
        promo:
          i === 9
            ? { type: "bogo" }
            : i === 3
              ? { type: "bundle", count: 3, price: 1100 }
              : {},
      });
    }
    for (const [i, name] of names.entries())
      await q.insert("customers", {
        tenant_id: "maple",
        id: "c" + i,
        name: name,
        phone: "+1212555" + (1010 + i),
        email: name.toLowerCase().replace(" ", ".") + "@example.com",
        points: 70 + i * 9,
        wallet: 5000,
      });
    await q.insert("events", {
      tenant_id: "maple",
      id: "ev1",
      name: "Winter Makers Market",
      venue: "Orchard Hall",
      starts_at: new Date(Date.now() - day),
      ends_at: new Date(Date.now() + 7 * day),
      tiers: [
        { name: "General Admission", price: 1500, capacity: 250, group: 1 },
        { name: "VIP", price: 4000, capacity: 50, group: 1 },
        { name: "Group Pass", price: 4500, capacity: 50, group: 4 },
      ],
    });
    await q.seedLots();
    const products = await q.find<Product>("products");
    let rng = 829;
    const rand = () => {
      rng = (rng * 16807) % 2147483647;
      return rng / 2147483647;
    };
    const sales: any[] = [],
      lines: any[] = [],
      payments: any[] = [];
    const now = new Date();
    const today = Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate(),
    );
    for (let d = 59; d >= 0; d--) {
      const count = Math.round(
        (66 + Math.sin(d * 1.76) * 14 + Math.cos(d * 0.33) * 13) *
          (1 - d * 0.004),
      );
      for (let i = 0; i < count; i++) {
        const idx = sales.length,
          customer = Math.floor(rand() * names.length),
          id = "s" + idx,
          product = products[Math.floor(rand() * products.length)];
        const sale = calculate(products, [
          { product_id: product.id, qty: 1 + Math.floor(rand() * 6) },
        ]);
        const offset =
          d === 0
            ? ((i + 1) / (count + 1)) * (now.getTime() - today)
            : day * (0.32 + 0.57 * rand());
        const r = rand(),
          channel =
            r < 0.626 ? "Retail POS" : r < 0.892 ? "E-commerce" : "Events";
        sales.push({
          id,
          reference: "TX-" + (12001 + idx),
          customer_id: "c" + customer,
          customer: names[customer],
          channel,
          created_at: new Date(today - d * day + offset).toISOString(),
          subtotal: sale.subtotal,
          tax: sale.tax,
          discount: sale.discount,
          total: sale.total,
          cashier: ["Alex Morgan", "Sam Taylor", "Riley Fox"][i % 3],
        });
        lines.push({ ...sale.items[0], sale_id: id });
        payments.push({
          sale_id: id,
          method: i % 5 === 0 ? "Cash" : "Card",
          amount: sale.total,
        });
      }
    }
    await q.seedMany("sales", sales);
    await q.seedMany("sale_lines", lines);
    await q.seedMany("payments", payments);
    for (let i = 0; i < 6; i++)
      await q.insert("orders", {
        tenant_id: "maple",
        id: "o" + i,
        reference: "ORD-" + (1052 + i),
        customer: names[i],
        address: 12 + i * 8 + " Spring Street, New York, NY",
        tracking: "TM10000" + i,
        items: [
          { product_id: "p" + i, qty: 1 },
          { product_id: "p8", qty: 2 },
        ],
      });
  });
}
