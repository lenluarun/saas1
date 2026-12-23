import type { Sale } from "./model";
export const labels = {
  legal: "Company legal name",
  store: "Store name",
  address: "Store address",
  registration: "CIN / GSTIN",
  food: "FSSAI",
  supply: "Place of supply",
  title: "Tax invoice",
  reference: "Invoice / Bill no.",
  order: "Order ID",
  counter: "Store / POS / Cashier",
  customer: "Customer name",
  ship: "Customer address",
  phone: "Mobile / Customer GSTIN",
  items: "Item description",
  quantity: "Total items",
  gross: "Gross total at MRP",
  offer: "Item / offer discount",
  before: "Subtotal before coupon",
  coupon: "Coupon",
  redeemed: "Loyalty points redeemed",
  tax: "Tax",
  round: "Round off",
  net: "Net payable incl. tax",
  payment: "Payment / tender details",
  paid: "Total paid",
  due: "Balance due",
  savings: "Total savings on this bill",
  breakdown: "GST tax breakup summary",
  loyalty: "Loyalty program summary",
  terms: "Terms & conditions",
  support: "Customer care",
  qr: "Digital receipt",
  footer: "Footer",
  custom: "Custom text",
};
export type Field = {
  key: keyof typeof labels;
  label: string;
  hidden?: boolean;
};
export const defaultFields = (blocks?: string[]): Field[] => {
  const keys = (Object.keys(labels) as Field["key"][]).filter(
    (k) => k !== "custom",
  );
  const block = (k: string) =>
    k === "qr"
      ? "QR code"
      : k === "footer"
        ? "Footer"
        : keys.indexOf(k as any) < keys.indexOf("items")
          ? "Brand"
          : k === "items" || k === "quantity"
            ? "Items"
            : "Tax summary";
  if (blocks)
    keys.sort((a, b) => blocks.indexOf(block(a)) - blocks.indexOf(block(b)));
  return keys.map((key) => ({ key, label: labels[key] }));
};
export type PrintRow = {
  field?: string;
  type:
    | "heading"
    | "name"
    | "line"
    | "columns"
    | "header"
    | "accent"
    | "qr"
    | "note";
  cells: string[];
};
export const decimal = (n: number) => (n / 100).toFixed(2);
export const inr = (n: number) => "₹" + decimal(n);
export const savings = (s: Pick<Sale, "items" | "discount">) =>
  s.discount +
  s.items.reduce(
    (n, l) =>
      n +
      Math.max(
        0,
        Math.round((l.regular ?? l.price) * l.qty) -
          Math.round(l.price * l.qty),
      ),
    0,
  );
export function invoiceRows(
  s: Sale,
  seller: { name: string; brand: any },
  url: string,
) {
  const b = seller.brand,
    c = b.invoice || {},
    v = s.details || {},
    sum = savings(s),
    gross = s.subtotal + sum - s.discount,
    coupon = s.items.reduce((x, l) => x + (l.coupon_discount || 0), 0),
    offer = sum - coupon,
    unpaid = s.status === "Preview",
    paid = unpaid ? 0 : s.payments.reduce((n, p) => n + p.amount, 0),
    refunded = s.status === "Refunded";
  const dt = new Date(s.created_at),
    date = dt
      .toLocaleDateString("en-GB", { timeZone: "Asia/Kolkata" })
      .replaceAll("/", "-"),
    time = dt.toLocaleTimeString("en-IN", {
      hour12: true,
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "Asia/Kolkata",
    });
  const rows: PrintRow[] = [];
  let field = "";
  const row = (type: PrintRow["type"], ...cells: string[]) => {
    rows.push({ type, cells, field });
  };
  const money = (name: string, n: number) => row("line", name, inr(n));
  const intra = b.taxSystem === "GST (intra-state)",
    inter = b.taxSystem === "GST (inter-state)";
  const groups = new Map<
    string,
    { rate: number; cat: string; base: number; tax: number }
  >();
  for (const l of s.items) {
    const cat = l.hsn || l.category || "-",
      key = l.tax + "|" + cat;
    const r = groups.get(key) || { cat, rate: l.tax, base: 0, tax: 0 };
    r.base += l.total - l.tax_amount;
    r.tax += l.tax_amount;
    groups.set(key, r);
  }
  const mask = v.mobile ? "••••••" + v.mobile.slice(-4) : "";
  const fields: Field[] = c.fields || defaultFields(b.template);
  for (const { key, label, hidden } of fields) {
    if (hidden || !Object.hasOwn(labels, key)) continue;
    field = key;
    const title = label || labels[key];
    switch (key) {
      case "legal":
        if (c.legal) row("heading", c.legal);
        break;
      case "store":
        row("name", seller.name);
        break;
      case "address":
        if (b.address) row("note", b.address);
        break;
      case "registration":
        if (c.cin || b.taxId)
          row(
            "note",
            [c.cin && "CIN " + c.cin, b.taxId && "GSTIN " + b.taxId]
              .filter(Boolean)
              .join("  |  "),
          );
        break;
      case "food":
        if (c.fssai) row("line", title, c.fssai);
        break;
      case "supply":
        if (c.place) row("line", title, c.place);
        break;
      case "title":
        row("heading", title.toUpperCase() + "  ·  " + s.status);
        break;
      case "reference":
        row("line", title + "  " + s.reference, date);
        break;
      case "order":
        row("line", title + "  " + s.id, time + " IST");
        break;
      case "counter":
        row(
          "line",
          title,
          [c.store, c.pos, s.cashier].filter(Boolean).join(" / "),
        );
        break;
      case "customer":
        row("line", title, s.customer);
        break;
      case "ship":
        if (v.address) row("line", title, v.address);
        break;
      case "phone":
        row(
          "line",
          title,
          [mask, v.gstin || "URP"].filter(Boolean).join(" / "),
        );
        break;
      case "items":
        row("header", title, "HSN", "MRP", "Disc.", "Net", "Qty", "Value");
        s.items.forEach((l, i) => {
          const mrp = l.regular ?? l.price,
            base = l.total - l.tax_amount + (l.coupon_discount || 0),
            off = Math.round(mrp * l.qty) - base;
          row(
            "columns",
            i + 1 + ". " + l.name,
            l.hsn || "-",
            decimal(mrp),
            decimal(off),
            decimal(Math.round(base / l.qty)),
            String(l.qty),
            decimal(base),
          );
          if (l.scheme)
            row("note", "Promo · " + l.scheme + " (included in discount)");
        });
        break;
      case "quantity":
        row(
          "line",
          title + "  " + s.items.length,
          "Total qty  " +
            Number(s.items.reduce((a, l) => a + l.qty, 0).toFixed(3)),
        );
        break;
      case "gross":
        money(title, gross);
        break;
      case "offer":
        money(title, -offer);
        break;
      case "before":
        money(title, gross - offer);
        break;
      case "coupon":
        money(title + (s.coupon ? " [" + s.coupon + "]" : ""), -coupon);
        break;
      case "redeemed":
        money(title + " (0 pts)", 0);
        break;
      case "tax":
        money(title, s.tax);
        break;
      case "round":
        money(title, 0);
        break;
      case "net":
        row("accent", title, inr(s.total));
        break;
      case "payment":
        row("heading", unpaid ? "Planned · " + title : title);
        for (const p of s.payments)
          money(p.method + (p.ref ? " · Ref " + p.ref : ""), p.amount);
        break;
      case "paid":
        money(refunded ? "Paid before refund" : title, paid);
        break;
      case "due":
        money(title, Math.max(0, s.total - paid));
        break;
      case "savings":
        row("accent", title, inr(sum));
        row(
          "note",
          "Products " +
            inr(offer) +
            "  +  Coupon " +
            inr(coupon) +
            "  +  Points " +
            inr(0),
        );
        break;
      case "breakdown": {
        row("heading", intra || inter ? title : b.taxSystem || "Tax summary");
        row(
          "header",
          "Slab",
          "HSN / Cat.",
          "Taxable",
          ...(intra ? ["CGST", "SGST"] : [inter ? "IGST" : "Tax"]),
          "Cess",
          "Total tax",
        );
        const partial = new Map<number, number>();
        let cgst = 0,
          base = 0;
        for (const g of groups.values()) {
          const prev = partial.get(g.rate) || 0,
            c = Math.floor((prev + g.tax) / 2) - Math.floor(prev / 2);
          partial.set(g.rate, prev + g.tax);
          cgst += c;
          base += g.base;
          row(
            "columns",
            g.rate / 100 + "%",
            g.cat,
            decimal(g.base),
            ...(intra ? [decimal(c), decimal(g.tax - c)] : [decimal(g.tax)]),
            "0.00",
            decimal(g.tax),
          );
        }
        row(
          "header",
          "Total",
          "",
          decimal(base),
          ...(intra
            ? [decimal(cgst), decimal(s.tax - cgst)]
            : [decimal(s.tax)]),
          "0.00",
          decimal(s.tax),
        );
        break;
      }
      case "loyalty":
        if (mask || s.points) {
          row("heading", title);
          row(
            "line",
            mask || "Member",
            refunded
              ? "Refunded"
              : (unpaid ? "Estimated " : "Earned ") +
                  (s.points || 0) +
                  " pts" +
                  (v.balance != null
                    ? "  ·  Balance " + v.balance + " pts"
                    : ""),
          );
        }
        break;
      case "terms":
        row("heading", title);
        row(
          "note",
          c.terms ||
            "Bring the original bill for exchanges. Perishable goods are non-returnable unless defective. E. & O.E.",
        );
        break;
      case "support":
        if (c.support) row("line", title, c.support);
        break;
      case "qr":
        if (url && v.qr !== false) row("qr", url, title);
        break;
      case "footer":
        if (b.footer) row("note", b.footer);
        break;
      case "custom":
        row("note", title);
        break;
    }
  }
  field = "adjustments";
  if (s.replacementFor) row("note", "Replacement sale for " + s.replacementFor);
  for (const c of s.credits || []) {
    row("heading", "Credit note " + c.reference);
    row(
      "note",
      new Date(c.created_at).toLocaleDateString("en-GB", {
        timeZone: "Asia/Kolkata",
      }) +
        " · Against " +
        s.reference,
    );
    for (const l of c.items) {
      const item = s.items.find((x) => x.product_id === l.product_id);
      money((item?.name || "Item") + " × " + l.qty, l.total);
    }
    money("Allocated discount", c.discount);
    money("Tax credited", c.tax);
    money("Refund recorded", c.total);
    for (const p of c.payments) money(p.method, p.amount);
    if (c.points) row("note", "Points reversed " + c.points);
    if (c.replacement) row("note", "Replacement invoice " + c.replacement);
  }
  for (const debit of s.debits || []) {
    const item = s.items.find((l) => l.product_id === debit.product_id);
    row("heading", "Debit note " + debit.reference);
    row(
      "note",
      new Date(debit.created_at).toLocaleDateString("en-GB", {
        timeZone: "Asia/Kolkata",
      }) +
        " · Against " +
        s.reference,
    );
    row("note", (item?.name || "Item") + " · " + debit.reason);
    money("Additional taxable amount", debit.taxable);
    money("Additional tax", debit.tax);
    money("Separate debit · unpaid at issue", debit.total);
  }
  if (s.credits?.length)
    money("Retained after returns", s.total - (s.refundTotal || 0));
  return rows;
}
// Tables become labelled pairs on rolls so HSN, prices and taxes never drift
// under the wrong heading when item names wrap.
export function rollRows(rows: PrintRow[]) {
  const out: PrintRow[] = [];
  let labels: string[] = [];
  for (const r of rows) {
    if (r.type === "header" && r.cells[0] !== "Total") {
      labels = r.cells;
      out.push({ type: "heading", cells: [r.cells[0]] });
      continue;
    }
    if (r.type !== "columns" && r.type !== "header") {
      out.push(r);
      continue;
    }
    out.push({ type: "heading", cells: [r.cells[0]] });
    for (let i = 1; i < r.cells.length; i++)
      if (r.cells[i])
        out.push({ type: "line", cells: [labels[i] || "", r.cells[i]] });
  }
  return out;
}

// Keep item details together. Only the GST table needs one labelled line
// per value on narrow paper. Reuse this order on screen and in the PDF.
export function receiptRows(rows: PrintRow[], compact: boolean) {
  if (!compact) return rows;
  let header: PrintRow | undefined;
  return rows.flatMap((r) => {
    if (r.field !== "breakdown" || r.type === "heading") return [r];
    if (!header) {
      header = r;
      return [];
    }
    return rollRows([header, r]).slice(1);
  });
}
