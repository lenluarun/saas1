import { query, transaction } from "./db";
import type { Query } from "./db";
import { hashPassword } from "./crypto";
import { randomBytes } from "node:crypto";
import { calculate, type Product } from "../shared/model";
export const demo =
  process.env.NODE_ENV === "test" && process.env.DEMO_MODE === "true";
const brand = {
  footer: "Thank you for shopping local.",
  primary: "#da633b",
  secondary: "#283e31",
  address: "",
  currency: "INR",
  taxSystem: "GST",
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
  await q("INSERT INTO tenants(id,name,slug,brand) VALUES($1,$2,$3,$4)", [
    id,
    name,
    slug,
    JSON.stringify(brand),
  ]);
  await q(
    "INSERT INTO staff(tenant_id,id,name,email,password,role,agency) VALUES($1,'owner',$2,$3,$4,'owner',$5)",
    [id, owner, email.toLowerCase(), await hashPassword(password), agency],
  );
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
    !!process.env.SETUP_TOKEN &&
    !demo &&
    !(await q("select 1 from tenants limit 1")).length
  );
}

export async function seed() {
  if ((await query("select id from tenants limit 1")).length) return;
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
      await q(
        "INSERT INTO products(tenant_id,id,name,sku,barcode,symbology,category,price,tax,stock,reorder,unit,image,batch,expiry,promo) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)",
        [
          "maple",
          "p" + i,
          g[0],
          "MM-" + (1001 + i),
          ean("08400000" + String(i + 1).padStart(4, "0")),
          "ean13",
          g[2],
          g[3],
          i === 0 || i === 8 || i === 9 ? 825 : 0,
          g[4],
          15,
          i === 5 || i === 7 ? "kg" : "ea",
          "/products/" + g[1] + ".jpg",
          "LOT-" + (2401 + i),
          new Date(Date.now() + (10 + i * 3) * day).toISOString().slice(0, 10),
          JSON.stringify(
            i === 9
              ? { type: "bogo" }
              : i === 3
                ? { type: "bundle", count: 3, price: 1100 }
                : {},
          ),
        ],
      );
    }
    for (const [i, name] of names.entries())
      await q(
        "INSERT INTO customers(tenant_id,id,name,phone,email,points,wallet) VALUES($1,$2,$3,$4,$5,$6,$7)",
        [
          "maple",
          "c" + i,
          name,
          "+1212555" + (1010 + i),
          name.toLowerCase().replace(" ", ".") + "@example.com",
          70 + i * 9,
          5000,
        ],
      );
    await q(
      "INSERT INTO events VALUES('maple','ev1','Winter Makers Market','Orchard Hall',$1,$2,$3)",
      [
        new Date(Date.now() - day),
        new Date(Date.now() + 7 * day),
        JSON.stringify([
          { name: "General Admission", price: 1500, capacity: 250, group: 1 },
          { name: "VIP", price: 4000, capacity: 50, group: 1 },
          { name: "Group Pass", price: 4500, capacity: 50, group: 4 },
        ]),
      ],
    );
    await q(
      "insert into lots(tenant_id,id,product_id,batch,expiry,quantity) select tenant_id,id,id,batch,expiry,stock from products where tenant_id='maple'",
    );
    const products = await q<Product>("select * from products");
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
    await q(
      "INSERT INTO sales(tenant_id,id,reference,customer_id,customer,channel,created_at,subtotal,tax,discount,total,cashier) SELECT 'maple',* FROM jsonb_to_recordset($1) x(id text,reference text,customer_id text,customer text,channel text,created_at timestamptz,subtotal int,tax int,discount int,total int,cashier text)",
      [JSON.stringify(sales)],
    );
    await q(
      "INSERT INTO sale_lines SELECT 'maple',* FROM jsonb_to_recordset($1) x(sale_id text,product_id text,qty real,name text,price int,tax int,discount int,tax_amount int,total int)",
      [JSON.stringify(lines)],
    );
    await q(
      "INSERT INTO payments SELECT 'maple',* FROM jsonb_to_recordset($1) x(sale_id text,method text,amount int)",
      [JSON.stringify(payments)],
    );
    for (let i = 0; i < 6; i++)
      await q(
        "INSERT INTO orders(tenant_id,id,reference,customer,address,tracking,items) values('maple',$1,$2,$3,$4,$5,$6)",
        [
          "o" + i,
          "ORD-" + (1052 + i),
          names[i],
          12 + i * 8 + " Spring Street, New York, NY",
          "TM10000" + i,
          JSON.stringify([
            { product_id: "p" + i, qty: 1 },
            { product_id: "p8", qty: 2 },
          ]),
        ],
      );
  });
}
