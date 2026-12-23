import { money, type Sale } from "../shared/model";

export type InvoiceSummary = Pick<
  Sale,
  "items" | "subtotal" | "tax" | "discount" | "total" | "refundTotal" | "debits"
>;
const plain = (text: string) => text.replace(/\s+/g, " ").trim();

// Keep contact details, billing addresses, QR data and payment references
// out of text drafts. A private document link requires explicit selection.
export function invoiceMessage(
  seller: string,
  reference: string,
  status: string,
  invoice: InvoiceSummary,
  pdf = "",
) {
  const header = [
    plain(seller),
    "Invoice #" + plain(reference) + " · " + plain(status),
    "",
  ];
  const lines = invoice.items.map(
    (item, i) =>
      i +
      1 +
      ". " +
      plain(item.name) +
      "\n   " +
      item.qty +
      (item.unit === "kg" ? " kg" : "") +
      " × " +
      money(item.price) +
      " · Line total " +
      money(item.total) +
      (item.discount ? " · Discount " + money(item.discount) : "") +
      (item.tax_amount ? " · Tax " + money(item.tax_amount) : ""),
  );
  const summary = [
    "",
    "Subtotal " + money(invoice.subtotal),
    ...(invoice.discount ? ["Discount −" + money(invoice.discount)] : []),
    "Tax " + money(invoice.tax),
    "Total " + money(invoice.total),
    ...(invoice.refundTotal
      ? [
          "Returned " + money(invoice.refundTotal),
          "Net " + money(invoice.total - invoice.refundTotal),
        ]
      : []),
    ...(invoice.debits?.length
      ? [
          "Separate debit notes at issue " +
            money(invoice.debits.reduce((n, d) => n + d.total, 0)),
        ]
      : []),
    ...(pdf ? ["", "Invoice PDF", pdf] : []),
    "",
    "Thank you for choosing " + plain(seller) + "!",
  ];
  const full = [...header, ...lines, ...summary].join("\n");
  let length = encodeURIComponent([...header, ...summary].join("\n")).length;
  let count = 0;
  for (const line of lines) {
    length += encodeURIComponent("\n" + line).length;
    if (length > 1650) break;
    count++;
  }
  const compact =
    count === lines.length
      ? full
      : [
          ...header,
          ...lines.slice(0, count),
          "… " + (lines.length - count) + " more items",
          ...summary,
        ].join("\n");
  return { full, compact };
}
