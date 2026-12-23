import { remaining } from "./returns";
import type { Sale } from "./model";

// Standard PAN-based GST registrations. A checksum does not establish
// registration status or ownership.
export function validGstin(value: string) {
  const id = value.trim().toUpperCase();
  if (
    !/^(0[1-9]|[12]\d|3[0-8]|97|99)[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(
      id,
    )
  )
    return false;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const product = parseInt(id[i], 36) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return (36 - (sum % 36)) % 36 === parseInt(id[14], 36);
}

export function checkTaxId(
  taxId: string,
  system: string,
  previous?: { taxId?: string; taxSystem?: string },
) {
  if (
    !system?.startsWith("GST") ||
    (previous?.taxId === taxId && previous.taxSystem === system)
  )
    return taxId;
  const id = taxId.trim().toUpperCase();
  if (id && !validGstin(id))
    throw Error("Check the business GSTIN format and check digit.");
  return id;
}

export function hsnReport(sales: Sale[]) {
  const groups = new Map<
    string,
    { code: string; rate: number; taxable: number; tax: number; total: number }
  >();
  for (const sale of sales) {
    if (sale.status === "Refunded" || sale.status === "Preview") continue;
    for (const line of remaining(sale)) {
      if (!line.qty) continue;
      const code = line.hsn?.trim().toUpperCase() || "Unclassified";
      const key = JSON.stringify([code, line.tax]);
      const group = groups.get(key) ?? {
        code,
        rate: line.tax,
        taxable: 0,
        tax: 0,
        total: 0,
      };
      group.taxable += line.total - line.tax_amount;
      group.tax += line.tax_amount;
      group.total += line.total;
      groups.set(key, group);
    }
  }
  return [...groups.values()].sort(
    (a, b) => a.code.localeCompare(b.code) || a.rate - b.rate,
  );
}
