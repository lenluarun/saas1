import type { Db, Document } from "mongodb";
import { createHash } from "node:crypto";
import { initialize } from "../server/schema";
export const tables =
  "tenants staff products customers sales sale_lines payments orders events tickets holds returns operations audit outbox invoice_counters gateway_sessions lots stock_movements portal_accounts event_listings bookings pass_claims bills".split(
    " ",
  );
type Rows = Record<string, Document[]>;
function canonical(value: any): any {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, canonical(value[k])]),
    );
  return value;
}
function signature(rows: Document[]) {
  return createHash("sha256")
    .update(
      rows
        .map((r) => JSON.stringify(canonical(r)))
        .sort()
        .join("\n"),
    )
    .digest("hex");
}
function safe(x: any) {
  const n = Number(x);
  if (!Number.isSafeInteger(n) || x == null)
    throw Error("Inexact amount or counter");
  return n;
}
export function prepare(data: Rows) {
  const tenants = new Set(data.tenants.map((t) => t.id));
  for (const t of data.tenants) t.status = "active";
  for (const table of tables)
    for (const row of data[table]) {
      if (
        !["tenants", "portal_accounts"].includes(table) &&
        !tenants.has(row.tenant_id)
      )
        throw Error("Unmapped tenant in " + table);
      if (table === "invoice_counters") row.next_value = safe(row.next_value);
      if (["lots", "stock_movements"].includes(table))
        row.quantity = Number(row.quantity);
      if (table === "staff" && row.agency) row.platform_role = "SUPER_ADMIN";
    }
  for (const [child, field, parent, global] of [
    ["sale_lines", "sale_id", "sales"],
    ["sale_lines", "product_id", "products"],
    ["payments", "sale_id", "sales"],
    ["sales", "customer_id", "customers"],
    ["tickets", "event_id", "events"],
    ["event_listings", "event_id", "events"],
    ["bookings", "account_id", "portal_accounts", "global"],
    ["bookings", "event_id", "events"],
    ["bookings", "invoice_id", "sales"],
    ["pass_claims", "ticket_id", "tickets"],
    ["pass_claims", "booking_id", "bookings"],
    ["pass_claims", "claimed_by", "portal_accounts", "global"],
    ["lots", "product_id", "products"],
    ["stock_movements", "lot_id", "lots"],
    ["returns", "sale_id", "sales"],
    ["gateway_sessions", "order_id", "orders"],
  ]) {
    const key = (r: Document, f: string) =>
      JSON.stringify([global || r.tenant_id, r[f]]);
    const ids = new Set(data[parent].map((r) => key(r, "id")));
    if (data[child].some((r) => r[field] != null && !ids.has(key(r, field))))
      throw Error("Broken reference " + child + "." + field);
  }
  const payments = new Map<string, bigint>();
  for (const p of data.payments) {
    const id = JSON.stringify([p.tenant_id, p.sale_id]);
    payments.set(id, (payments.get(id) || 0n) + BigInt(safe(p.amount)));
  }
  for (const s of data.sales)
    if (
      payments.get(JSON.stringify([s.tenant_id, s.id])) !==
        BigInt(safe(s.total)) ||
      safe(s.subtotal) - safe(s.discount) + safe(s.tax) !== s.total
    )
      throw Error("Sale reconciliation failed");
  return data;
}
export async function transfer(
  read: (name: string) => Promise<Document[]>,
  target: Db,
  write: boolean,
) {
  // The importer targets a new database. It never merges partial runs or alters source data.
  const data: Rows = {};
  for (const table of tables) data[table] = await read(table);
  prepare(data);
  const totals = (rows: Document[], field: string) =>
    String(rows.reduce((sum, r) => sum + BigInt(safe(r[field])), 0n));
  const counts = Object.fromEntries(tables.map((k) => [k, data[k].length]));
  const result = {
    counts,
    salesPaise: totals(data.sales, "total"),
    paymentsPaise: totals(data.payments, "amount"),
    billsPaise: totals(data.bills, "total"),
    walletPaise: totals(data.customers, "wallet"),
  };
  if (!write) return result;
  for (const c of await target
    .listCollections({}, { nameOnly: true })
    .toArray())
    if (await target.collection(c.name).findOne({}, { projection: { _id: 1 } }))
      throw Error("Destination is not empty");
  await initialize(target);
  await target
    .collection("migration")
    .insertOne({ _id: 1 as any, state: "importing", started: new Date() });
  for (const table of tables) {
    const c = target.collection(table),
      rows = data[table],
      expected = signature(rows);
    for (let i = 0; i < rows.length; i += 250)
      await c.insertMany(rows.slice(i, i + 250));
    const copy = await c.find({}, { projection: { _id: 0 } }).toArray();
    if (copy.length !== counts[table] || signature(copy) !== expected)
      throw Error("Verification failed for " + table);
  }
  await target
    .collection("migration")
    .updateOne(
      { state: "importing" },
      { $set: { state: "verified", result, finished: new Date() } },
    );
  return result;
}
