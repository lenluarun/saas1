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
  await q(
    "insert into lots(tenant_id,id,product_id,batch,expiry,quantity) values($1,$2,$3,$4,$5,$6) on conflict(tenant_id,product_id,batch) do update set quantity=lots.quantity+excluded.quantity,expiry=excluded.expiry",
    [t, randomUUID(), product, batch || "OPEN", expiry, quantity],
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
  const rows = await q(
    "select * from lots where product_id=$1 and quantity>0 and ($2 or expiry is null or expiry>=CURRENT_DATE) order by expiry nulls last,id for update",
    [product, allowExpired],
  );
  let need = quantity;
  for (const r of rows) {
    if (need <= 0) break;
    const take = Math.min(need, Number(r.quantity));
    await q("update lots set quantity=quantity-$1 where id=$2", [take, r.id]);
    await q("insert into stock_movements values($1,$2,$3,$4,$5)", [
      t,
      randomUUID(),
      source,
      r.id,
      take,
    ]);
    need = Math.round((need - take) * 1000) / 1000;
  }
  if (need > 0) throw Error("Insufficient unexpired stock for this product");
}
export async function restore(q: Query, id: string) {
  const rows = await q(
    "select lot_id,quantity from stock_movements where source=$1 order by lot_id",
    [id],
  );
  for (const m of rows)
    await q("update lots set quantity=quantity+$1 where id=$2", [
      m.quantity,
      m.lot_id,
    ]);
  return rows.length;
}
