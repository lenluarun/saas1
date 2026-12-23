import type { Line, Pay, Sale } from "./model";

export type CreditNote = {
  reference: string;
  created_at: string;
  items: (Line & { tax: number; discount: number; total: number })[];
  total: number;
  tax: number;
  discount: number;
  points: number;
  payments: Pay[];
  replacement?: string;
};

// Quantities are thousandths. Calculate differences of cumulative rounded
// shares so splitting one return cannot create or lose a paise.
export function shareOf(amount: number, part: number, whole: number) {
  if (
    ![amount, part, whole].every((n) => Number.isSafeInteger(n) && n >= 0) ||
    part > whole
  )
    throw Error("Invalid original amount");
  if (!whole) return 0;
  const denominator = BigInt(whole);
  return Number(
    (BigInt(amount) * BigInt(part) + denominator / 2n) / denominator,
  );
}
function units(qty: number) {
  const count = Math.round(qty * 1000);
  if (
    !Number.isSafeInteger(count) ||
    count < 0 ||
    Math.abs(qty * 1000 - count) > 0.00001
  )
    throw Error("Use up to three decimals for weight");
  return count;
}
export function remaining(sale: Sale) {
  if (!sale.credits?.length) return sale.items;
  const credits = (sale.credits || []).flatMap((c) => c.items);
  return sale.items.map((item) => {
    const returned = credits.filter((l) => l.product_id === item.product_id);
    const sum = (key: "total" | "tax" | "discount") =>
      returned.reduce((n, l) => n + l[key], 0);
    return {
      ...item,
      qty:
        (units(item.qty) - returned.reduce((n, l) => n + units(l.qty), 0)) /
        1000,
      total: item.total - sum("total"),
      tax_amount: item.tax_amount - sum("tax"),
      discount: item.discount - sum("discount"),
    };
  });
}
export function netPayments(sale: Sale) {
  return sale.payments.map(({ method, amount }) => ({
    method,
    amount:
      amount -
      (sale.credits || []).reduce(
        (n, c) =>
          n + (c.payments.find((p) => p.method === method)?.amount || 0),
        0,
      ),
  }));
}
export function netTotal(sale: Sale) {
  return sale.status === "Refunded" ? 0 : sale.total - (sale.refundTotal || 0);
}
export function quoteReturn(sale: Sale, lines: Line[]) {
  if (
    sale.status === "Refunded" ||
    !lines.length ||
    new Set(lines.map((l) => l.product_id)).size !== lines.length
  )
    throw Error("Select each available item only once");
  const available = remaining(sale);
  const items = lines.map(({ product_id, qty }) => {
    const i = sale.items.findIndex((l) => l.product_id === product_id);
    const original = sale.items[i];
    if (!original || units(qty) <= 0 || units(qty) > units(available[i].qty))
      throw Error("Check the remaining quantity");
    if (
      !Number.isInteger(qty) &&
      original.unit !== "kg" &&
      Number.isInteger(original.qty)
    )
      throw Error("Return whole units for this item");
    const whole = units(original.qty),
      before = whole - units(available[i].qty),
      after = before + units(qty);
    const slice = (amount: number) =>
      shareOf(amount, after, whole) - shareOf(amount, before, whole);
    const tax = slice(original.tax_amount);
    return {
      product_id,
      qty,
      tax,
      discount: slice(original.discount),
      total: slice(original.total - original.tax_amount) + tax,
    };
  });
  const sum = (key: "total" | "tax" | "discount") =>
    items.reduce((n, l) => n + l[key], 0);
  const total = sum("total"),
    refunded = sale.refundTotal || 0;
  const balances = netPayments(sale);
  let paid = balances.reduce((n, p) => n + p.amount, 0),
    due = total;
  if (total > paid || total > netTotal(sale))
    throw Error("Refund exceeds remaining payment");
  // Allocate only against outstanding tenders. The last takes the remainder.
  const payments = balances
    .sort((a, b) => a.method.localeCompare(b.method))
    .map((p) => {
      const amount = shareOf(p.amount, due, paid);
      paid -= p.amount;
      due -= amount;
      return { method: p.method, amount };
    })
    .filter((p) => p.amount > 0);
  if (due) throw Error("Check payment amounts");
  // Older receipt claims set the flag without copying the earned amount.
  const earned =
    sale.points || (sale.loyalty_claimed ? Math.floor(sale.total / 100) : 0);
  const points =
    shareOf(earned, refunded + total, sale.total) -
    shareOf(earned, refunded, sale.total);
  const full = available.every(
    (l) =>
      units(l.qty) ===
      units(items.find((x) => x.product_id === l.product_id)?.qty || 0),
  );
  return {
    full,
    items,
    total,
    tax: sum("tax"),
    discount: sum("discount"),
    points,
    payments,
  };
}

export type DebitNote = {
  reference: string;
  created_at: string;
  product_id: string;
  reason: string;
  taxable: number;
  tax: number;
  total: number;
};

// A separate unpaid correction at the original line's tax rate.
// No customer balance, captured payment or stock quantity changes here.
export function debitAmount(taxable: number, rate: number) {
  if (
    !Number.isSafeInteger(taxable) ||
    taxable <= 0 ||
    taxable > 100000000 ||
    !Number.isSafeInteger(rate) ||
    rate < 0 ||
    rate > 10000
  )
    throw Error("Check the taxable amount and item rate");
  const tax = Math.round((taxable * rate) / 10000);
  return { taxable, tax, total: taxable + tax };
}
