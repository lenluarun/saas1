import { randomUUID } from "node:crypto";
import type { Query } from "./db";
export async function receive(
  q: Query,
  t: string,
  product: string,
  batch: string,
  expiry: string | null,
  quantity: number,
) {
  if (!quantity) return;
  await q.change(
    "lots",
    { tenant_id: t, product_id: product, batch: batch || "OPEN" },
    {
      $setOnInsert: { id: randomUUID() },
      $inc: { quantity },
      $set: { expiry },
    },
    true,
  );
}
export async function consume(
  q: Query,
  t: string,
  product: string,
  quantity: number,
  source: string,
  allowExpired = false,
) {
  const rows = await q.lots(product, allowExpired);
  let need = quantity;
  for (const r of rows) {
    if (need <= 0) break;
    const take = Math.min(need, Number(r.quantity));
    await q.adjustLot(r.id, -take);
    await q.insert("stock_movements", {
      tenant_id: t,
      id: randomUUID(),
      source: source,
      lot_id: r.id,
      quantity: take,
    });
    need = Math.round((need - take) * 1000) / 1000;
  }
  if (need > 0) throw Error("Insufficient unexpired stock for this product");
}
export async function restore(q: Query, id: string) {
  const rows = await q.find("stock_movements", { source: id }, { lot_id: 1 });
  for (const m of rows) await q.adjustLot(m.lot_id, m.quantity);
  return rows.length;
}
