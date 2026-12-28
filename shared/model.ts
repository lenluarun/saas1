export const roles = [
  "owner",
  "manager",
  "cashier",
  "gate",
  "packer",
  "floor",
] as const;
export type Role = (typeof roles)[number];
export type Page =
  | "Overview"
  | "Point of sale"
  | "Inventory"
  | "Orders"
  | "Events"
  | "Customers"
  | "Reports"
  | "Bill generator"
  | "Booking office"
  | "Receipt studio"
  | "Settings"
  | "Agency"
  | "Scanner";
export const access: Record<Role, Page[]> = {
  owner: [
    "Overview",
    "Point of sale",
    "Inventory",
    "Orders",
    "Events",
    "Customers",
    "Reports",
    "Booking office",
    "Bill generator",
    "Receipt studio",
    "Settings",
    "Agency",
    "Scanner",
  ],
  manager: [
    "Inventory",
    "Point of sale",
    "Orders",
    "Events",
    "Customers",
    "Booking office",
    "Bill generator",
    "Receipt studio",
    "Settings",
    "Scanner",
  ],
  cashier: ["Point of sale", "Scanner"],
  gate: ["Scanner"],
  packer: ["Orders", "Scanner"],
  floor: ["Scanner", "Inventory", "Point of sale"],
};
export const roleLabels: Record<Role, string> = {
  owner: "Business owner",
  manager: "Store manager",
  cashier: "Cashier",
  gate: "Gate scanner",
  packer: "Warehouse packer",
  floor: "Floor associate",
};
export type User = {
  department?: string;
  event_id?: string;
  id: string;
  name: string;
  role: Role;
  agency: boolean;
  tenant_id: string;
};
export type Tenant = {
  contract?: string;
  monthly_fee?: number;
  annual_discount?: number;
  billing_cycle?: "monthly" | "yearly";
  google_extras?: number;
  expires?: string | Date | null;
  parent_id?: string;
  id: string;
  name: string;
  slug: string;
  plan: string;
  brand: any;
  features: Record<string, boolean>;
};
export type Product = {
  hsn?: string;
  regular?: number;
  id: string;
  name: string;
  sku: string;
  barcode: string;
  symbology: string;
  category: string;
  price: number;
  tax: number;
  stock: number;
  reorder: number;
  unit: string;
  image: string;
  batch: string;
  expiry: string | null;
  promo: any;
};
export const itemQR = (p: Product) => "item:" + p.barcode;
export type Customer = {
  id: string;
  name: string;
  phone: string;
  points: number;
  wallet: number;
  email: string;
};
export type Line = { product_id: string; qty: number };
export type Pay = {
  ref?: string;
  method: "Cash" | "Card" | "UPI" | "Wallet" | "Store credit";
  amount: number;
};
export type SoldLine = Line & {
  unit?: string;
  hsn?: string;
  category?: string;
  scheme?: string;
  regular?: number;
  coupon_discount?: number;
  name: string;
  price: number;
  tax: number;
  discount: number;
  total: number;
  tax_amount: number;
};
export type Sale = {
  debits?: import("./returns").DebitNote[];
  credits?: import("./returns").CreditNote[];
  refundTotal?: number;
  replacementFor?: string;
  details?: {
    mobile?: string;
    balance?: number;
    qr?: boolean;
    address?: string;
    gstin?: string;
  };
  coupon?: string;
  points?: number;
  loyalty_claimed?: boolean;
  seller?: { name: string; brand: any };
  id: string;
  reference: string;
  customer_id: string | null;
  customer: string;
  channel: string;
  created_at: string;
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
  payments: Pay[];
  items: SoldLine[];
  status: string;
  cashier: string;
};
export type EventRow = {
  published?: boolean;
  questions?: import("./tickets").Question[];
  deleted_at?: string | null;
  id: string;
  name: string;
  venue: string;
  starts_at: string;
  ends_at: string;
  tiers: { name: string; price: number; capacity: number; group: number }[];
  issued: number;
  admitted: number;
};
export type OrderRow = {
  id: string;
  reference: string;
  customer: string;
  address: string;
  tracking: string;
  status: string;
  items: Line[];
  packed: Record<string, number>;
  created_at: string;
};
export type Data = {
  testCatalog?: boolean;
  itemReturns?: boolean;
  tenant: Tenant;
  user: User;
  products: Product[];
  sales: Sale[];
  customers: Customer[];
  events: EventRow[];
  orders: OrderRow[];
  staff: User[];
  template: string[];
  holds: { id: string; name: string; items: Line[] }[];
  attendance: { gate: string; time: string; admit: number }[];
  integrations: Record<string, boolean>;
  sync: string;
};
let displayCurrency = "INR";
export const setCurrency = (c: string) => {
  displayCurrency = ["INR"].includes(c) ? c : "INR";
};
export const money = (cents: number, digits = 2, currency = displayCurrency) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(cents / 100);
export const qtyLabel = (qty: number) => Number(qty.toFixed(3)).toString();
export function calculate(
  products: Product[],
  lines: Line[],
  coupon = "",
  coupons: Record<string, number> = {},
) {
  if (!lines.length) throw Error("Add at least one item");
  if (coupon && !Object.hasOwn(coupons, coupon.toUpperCase()))
    throw Error("Unknown coupon code");
  const seen = new Set<string>();
  const items: SoldLine[] = lines.map((l) => {
    const p = products.find((x) => x.id === l.product_id);
    if (
      !p ||
      seen.has(l.product_id) ||
      !Number.isFinite(l.qty) ||
      l.qty <= 0 ||
      l.qty > 100000 ||
      Math.abs(l.qty * 1000 - Math.round(l.qty * 1000)) > 0.00001 ||
      (p.unit !== "kg" && !Number.isInteger(l.qty))
    )
      throw Error("Invalid item or quantity");
    seen.add(l.product_id);
    const gross = Math.round(p.price * l.qty);
    let saving = p.promo?.type === "bogo" ? Math.floor(l.qty / 2) * p.price : 0;
    if (p.promo?.type === "bundle")
      saving =
        Math.floor(l.qty / p.promo.count) *
        Math.max(0, p.price * p.promo.count - p.promo.price);
    const discount = Math.min(
      gross,
      saving +
        Math.round(
          ((gross - saving) * (coupons[coupon.toUpperCase()] || 0)) / 100,
        ),
    );
    const tax_amount = Math.round(((gross - discount) * p.tax) / 10000);
    return {
      ...l,
      name: p.name,
      hsn: p.hsn,
      unit: p.unit,
      category: p.category,
      scheme:
        p.promo?.type === "bogo"
          ? "Buy one get one"
          : p.promo?.type === "bundle"
            ? "Bundle of " + p.promo.count
            : undefined,
      regular: p.regular || p.price,
      coupon_discount: discount - saving,
      price: p.price,
      tax: p.tax,
      discount,
      tax_amount,
      total: gross - discount + tax_amount,
    };
  });
  const sum = (key: "discount" | "tax_amount" | "total") =>
    items.reduce((a, l) => a + l[key], 0);
  return {
    items,
    subtotal: items.reduce((a, l) => a + Math.round(l.price * l.qty), 0),
    discount: sum("discount"),
    tax: sum("tax_amount"),
    total: sum("total"),
  };
}

export function mobile(value: string) {
  const digits = value.replace(/[^0-9]/g, "");
  if (digits.length === 10 && !value.startsWith("+")) return "91" + digits;
  if (digits.length === 11 && digits.startsWith("0"))
    return "91" + digits.slice(1);
  return digits;
}
export function upiUri(tenant: { name: string; brand: any }, amount: number) {
  return (
    "upi://pay?" +
    new URLSearchParams({
      pa: tenant.brand.upi,
      pn: tenant.name,
      cu: "INR",
      am: (amount / 100).toFixed(2),
    })
      .toString()
      .replaceAll("+", "%20")
  );
}
export function taxRows(
  items: { tax: number; tax_amount: number }[],
  regime: string,
) {
  const slabs = new Map<number, number>();
  for (const l of items)
    slabs.set(l.tax, (slabs.get(l.tax) || 0) + l.tax_amount);
  const taxes: [string, number][] = [];
  for (const [rate, n] of slabs) {
    if (!rate || !n) continue;
    if (regime === "GST (intra-state)")
      taxes.push(
        ["CGST " + rate / 200 + "%", Math.floor(n / 2)],
        ["SGST " + rate / 200 + "%", n - Math.floor(n / 2)],
      );
    else
      taxes.push([
        (regime === "GST (inter-state)" ? "IGST" : regime) +
          " " +
          rate / 100 +
          "%",
        n,
      ]);
  }
  return taxes;
}

export type InvoiceLine = {
  label: string;
  quantity: number;
  price: number;
  tax: number;
  discount?: number;
};
export function billAmount(items: InvoiceLine[], percent = 0) {
  const lines = items.map((l, i) => {
    const gross = Math.round(l.price * l.quantity);
    const promo = Math.round((gross * (l.discount || 0)) / 100);
    const coupon_discount = Math.round(((gross - promo) * percent) / 100);
    const discount = promo + coupon_discount;
    const tax_amount = Math.round(((gross - discount) * l.tax) / 100);
    return {
      product_id: String(i),
      qty: l.quantity,
      name: l.label,
      price: l.price,
      tax: Math.round(l.tax * 100),
      discount,
      coupon_discount,
      tax_amount,
      total: gross - discount + tax_amount,
    };
  });
  const sum = (k: "discount" | "total" | "tax_amount") =>
    lines.reduce((n, l) => n + l[k], 0);
  const tax = sum("tax_amount"),
    total = sum("total"),
    discount = sum("discount");
  return {
    items: lines,
    discount,
    tax,
    total,
    subtotal: total - tax + discount,
  };
}
export function invoiceSummary(
  sale: Pick<
    Sale,
    "items" | "discount" | "total" | "subtotal" | "coupon" | "tax"
  >,
  regime: string,
): [string, number][] {
  const savings = sale.items.reduce(
    (n, l) =>
      n +
      Math.max(
        0,
        Math.round((l.regular ?? l.price) * l.qty) -
          Math.round(l.price * l.qty),
      ),
    0,
  );
  const coupon = sale.items.reduce((n, l) => n + (l.coupon_discount || 0), 0);
  const rows: [string, number][] = [["Subtotal", sale.subtotal + savings]];
  if (savings + sale.discount - coupon)
    rows.push(["Product discount", -(savings + sale.discount - coupon)]);
  if (coupon) rows.push(["Coupon " + (sale.coupon || ""), -coupon]);
  const taxes = taxRows(sale.items, regime);
  rows.push(...taxes);
  if (!taxes.length && sale.tax) rows.push(["Tax", sale.tax]);
  rows.push(["Total", sale.total]);
  return rows;
}
