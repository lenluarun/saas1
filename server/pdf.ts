import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import QRCode from "qrcode";
import { invoiceSummary, type Sale } from "../shared/model";

type Invoice = Pick<
  Sale,
  | "reference"
  | "customer"
  | "items"
  | "total"
  | "discount"
  | "subtotal"
  | "tax"
  | "coupon"
  | "points"
  | "payments"
>;
export async function renderPdf(
  s: Invoice,
  seller: { name: string; brand: any },
  date: string,
  status: string,
  qr: string,
  caption: string,
  notes = "",
) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(s.reference);
  const regular = await pdf.embedFont(StandardFonts.Helvetica),
    bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const supported = new Set(regular.getCharacterSet());
  const clean = (v: string) =>
    Array.from(v.replace(/₹/g, "INR ").replace(/\s+/g, " "), (c) =>
      supported.has(c.codePointAt(0)!) ? c : "?",
    ).join("");
  const amount = (n: number) => "INR " + (n / 100).toFixed(2);
  let page = pdf.addPage([595, 842]),
    y = 795;
  function next(height: number) {
    if (y > height + 44) return;
    page = pdf.addPage([595, 842]);
    y = 795;
    row(s.reference, "Continued", 10, true);
  }
  function row(left: string, right = "", size = 11, strong = false) {
    const font = strong ? bold : regular;
    const width = 510 - font.widthOfTextAtSize(clean(right), size);
    let text = clean(left);
    do {
      next(size + 8);
      let end = Math.min(text.length, 110);
      while (
        end > 1 &&
        font.widthOfTextAtSize(text.slice(0, end), size) > width
      )
        end--;
      page.drawText(text.slice(0, end), {
        font,
        x: 40,
        y,
        size,
        color: rgb(0.07, 0.11, 0.15),
      });
      if (right)
        page.drawText(clean(right), {
          font,
          x: 555 - font.widthOfTextAtSize(clean(right), size),
          y,
          size,
        });
      text = text.slice(end);
      right = "";
      y -= size + 7;
    } while (text);
  }
  function rule() {
    page.drawLine({
      start: { x: 40, y },
      end: { x: 555, y },
      color: rgb(0.75, 0.78, 0.8),
      thickness: 0.7,
    });
    y -= 20;
  }
  page.drawRectangle({
    x: 40,
    y: 814,
    width: 515,
    height: 6,
    color: rgb(1, 0.84, 0.14),
  });
  row(seller.name, "INVOICE", 17, true);
  if (seller.brand.address) row(seller.brand.address);
  if (seller.brand.taxId) row("Tax ID " + seller.brand.taxId);
  row(s.reference, status, 12, true);
  row(date);
  row("Bill to: " + s.customer);
  rule();
  row("Item / quantity", "Incl. tax", 11, true);
  for (const l of s.items) {
    next(70);
    row(l.name, amount(l.total), 11, true);
    row(
      l.qty +
        " x " +
        amount(l.price) +
        (l.regular && l.regular > l.price
          ? "   Regular " + amount(l.regular)
          : "") +
        (l.discount ? "   Discount " + amount(l.discount) : "") +
        "   Tax " +
        l.tax / 100 +
        "% (" +
        amount(l.tax_amount) +
        ")",
      "",
      9,
    );
  }
  next(145);
  rule();
  for (const [label, n] of invoiceSummary(s, seller.brand.taxSystem || "Tax"))
    row(label, amount(n), label === "Total" ? 14 : 11, label === "Total");
  for (const p of s.payments) row(p.method, amount(p.amount));
  if (s.points && status !== "Refunded") row("Points earned: " + s.points);
  if (notes) row(notes);
  if (qr) {
    next(158);
    const img = await pdf.embedPng(
      await QRCode.toBuffer(qr, { width: 360, margin: 3 }),
    );
    page.drawImage(img, { x: 40, y: y - 126, width: 126, height: 126 });
    y -= 139;
    row(caption, "", 10, true);
  }
  return Buffer.from(await pdf.save());
}

export function receiptPdf(
  sale: Sale,
  seller: { name: string; brand: any },
  url: string,
) {
  return renderPdf(
    sale,
    seller,
    new Date(sale.created_at).toLocaleString("en-IN", {
      timeZone: "Asia/Kolkata",
    }),
    sale.status,
    url,
    "Digital receipt",
    seller.brand.footer,
  );
}
