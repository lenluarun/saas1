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
  id: string;
  name: string;
  role: Role;
  agency: boolean;
  tenant_id: string;
};
export type Tenant = {
  id: string;
  name: string;
  slug: string;
  plan: string;
  brand: any;
  features: Record<string, boolean>;
};
export type Product = {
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
  method: "Cash" | "Card" | "UPI" | "Wallet" | "Store credit";
  amount: number;
};
export type SoldLine = Line & {
  name: string;
  price: number;
  tax: number;
  discount: number;
  total: number;
  tax_amount: number;
};
export type Sale = {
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
let displayCurrency = "USD";
export const setCurrency = (c: string) => {
  displayCurrency = ["USD", "EUR", "GBP", "INR"].includes(c) ? c : "USD";
};
export const money = (cents: number, digits = 2, currency = displayCurrency) =>
  new Intl.NumberFormat("en-US", {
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
  coupons: Record<string, number> = { WELCOME10: 10 },
) {
  if (!lines.length) throw Error("Add at least one item");
  if (coupon && !(coupon.toUpperCase() in coupons))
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
