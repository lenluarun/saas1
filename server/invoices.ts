import type { Query } from "./db";
export async function invoiceNumber(q: Query, t: string) {
  const [r] = await q.change(
    "invoice_counters",
    { tenant_id: t },
    { $inc: { next_value: 1 } },
    true,
  );
  return "INV-" + String(r.next_value).padStart(7, "0");
}
