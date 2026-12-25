import { randomUUID } from "node:crypto";
import type { Query } from "./db";
import { pick } from "../shared/putAway";
export async function receive(
  q: Query,
  t: string,
  product: string,
  batch: string,
  expiry: string | null,
  quantity: number,
) {
  if (!quantity) return;
  // Keep receipts at the same thousandth precision as picks and returns.
  await q.change(
    "lots",
    { tenant_id: t, product_id: product, batch: batch || "OPEN" },
    [{ $set: {
      id: { $ifNull: ["$id", randomUUID()] },
      quantity: { $round: [{ $add: [{ $ifNull: ["$quantity", 0] }, quantity] }, 3] },
      expiry: { $literal: expiry },
    } }],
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
    if (r.bins?.length)
      await q.change("lots", { id: r.id }, { $set: { bins: pick(r.bins, take) } });
    await q.insert("stock_movements", {
      tenant_id: t,
      id: randomUUID(),
      source: source,
      product_id: product,
      lot_id: r.id,
      quantity: take,
    });
    need = Math.round((need - take) * 1000) / 1000;
  }
  if (need > 0) throw Error("Insufficient unexpired stock for this product");
}
// Legacy movements identify products through the original lot only.
export async function restore(
  q: Query,
  t: string,
  sale: { id: string; reference: string },
  lines: { product_id: string; qty: number }[],
) {
  const movements = await q.find(
    "stock_movements",
    { source: sale.id },
    { _id: 1 },
  );
  const lots = await q.find(
    "lots",
    { id: { $in: movements.map((m) => m.lot_id) } },
    {},
    "id product_id",
  );
  const products = new Map(lots.map((l) => [l.id, l.product_id]));
  for (const line of lines) {
    let need = Math.round(line.qty * 1000);
    for (const m of movements) {
      if (!need) break;
      if (products.get(m.lot_id) !== line.product_id) continue;
      const take = Math.min(
        need,
        Math.round(m.quantity * 1000) - (m.restoredUnits || 0),
      );
      if (take <= 0) continue;
      // Returns re-enter receiving in their original lot. Only a physical
      // placement can put them back on a shelf.
      await q.adjustLot(m.lot_id, take / 1000);
      await q.change(
        "stock_movements",
        { id: m.id, source: sale.id },
        { $inc: { restoredUnits: take } },
      );
      need -= take;
    }
    if (need) {
      if (movements.length)
        throw Error(
          "Check the original stock batches before returning this item",
        );
      await receive(
        q,
        t,
        line.product_id,
        "RETURN-" + sale.reference,
        null,
        line.qty,
      );
    }
    await q.stock(line.product_id, line.qty);
  }
}
