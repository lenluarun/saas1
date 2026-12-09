import type { Query } from "./db";
export async function invoiceNumber(q: Query, t: string) {
  const [r] = await q(
    "insert into invoice_counters(tenant_id,next_value) values($1,1) on conflict(tenant_id) do update set next_value=invoice_counters.next_value+1 returning next_value",
    [t],
  );
  return "INV-" + String(r.next_value).padStart(7, "0");
}
