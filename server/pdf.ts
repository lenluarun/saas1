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

import { rollRows, invoiceRows } from "../shared/invoice";
const ink = rgb(0.06, 0.12, 0.19),
  muted = rgb(0.28, 0.34, 0.4),
  gold = rgb(1, 0.85, 0.18),
  light = rgb(0.93, 0.95, 0.96);
async function canvas(title: string) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(title);
  const regular = await pdf.embedFont(StandardFonts.Helvetica),
    bold = await pdf.embedFont(StandardFonts.HelveticaBold),
    chars = new Set(regular.getCharacterSet());
  const clean = (s: string) =>
    Array.from(String(s).replace(/₹/g, "INR ").replace(/\s+/g, " "), (c) =>
      chars.has(c.codePointAt(0)!) ? c : "?",
    ).join("");
  function wrap(value: string, width: number, size: number, strong = false) {
    const font = strong ? bold : regular,
      lines: string[] = [];
    let text = clean(value);
    do {
      let i = Math.min(text.length, Math.ceil((width / size) * 5));
      while (i > 1 && font.widthOfTextAtSize(text.slice(0, i), size) > width)
        i--;
      if (i < text.length && text.lastIndexOf(" ", i) > i * 0.58)
        i = text.lastIndexOf(" ", i);
      lines.push(text.slice(0, i));
      text = text.slice(i).trimStart();
    } while (text);
    return lines;
  }
  return { pdf, regular, bold, wrap };
}
export async function ticketPdf(r: any, code: string) {
  const { pdf, regular, bold, wrap } = await canvas("Admission ticket");
  const page = pdf.addPage([450, 630]);
  page.drawRectangle({ x: 26, y: 604, width: 398, height: 6, color: gold });
  page.drawText("ENTRY PASS", {
    x: 26,
    y: 567,
    size: 18,
    font: bold,
    color: ink,
  });
  page.drawText("ADMIT " + r.admit, {
    x: 328,
    y: 568,
    size: 13,
    font: bold,
    color: ink,
  });
  let y = 532;
  for (const [value, size, heavy] of [
    [r.name, 18, true],
    [r.venue, 12, false],
    [
      new Date(r.starts_at).toLocaleString("en-IN", {
        timeZone: "Asia/Kolkata",
      }) + " IST",
      12,
      false,
    ],
    [r.holder || "Guest", 13, true],
    [r.tier, 12, false],
  ] as const) {
    const lines = wrap(value, 390, size, heavy);
    for (const [i, s] of lines.slice(0, 2).entries()) {
      page.drawText(i === 1 && lines.length > 2 ? s.slice(0, -3) + "..." : s, {
        x: 28,
        y,
        size,
        font: heavy ? bold : regular,
        color: ink,
      });
      y -= size + 4;
    }
    y -= 4;
  }
  const image = await pdf.embedPng(
    await QRCode.toBuffer(code, {
      width: 510,
      margin: 4,
      errorCorrectionLevel: "M",
    }),
  );
  page.drawImage(image, { x: 124, y: 96, width: 202, height: 202 });
  if (code.length <= 20)
    page.drawText(code, {
      x: 225 - bold.widthOfTextAtSize(code, 20) / 2,
      y: 78,
      font: bold,
      size: 20,
      color: ink,
    });
  page.drawLine({
    start: { x: 26, y: 59 },
    end: { x: 424, y: 59 },
    color: light,
  });
  page.drawText("Present at the gate  /  Single use  /  Keep your QR private", {
    x: 68,
    y: 34,
    size: 11,
    font: bold,
    color: ink,
  });
  return Buffer.from(await pdf.save());
}
export async function receiptPdf(
  sale: Sale,
  seller: { name: string; brand: any },
  url: string,
  width = "A4",
) {
  if (width === "58mm" || width === "80mm")
    return rollPdf(sale, seller, url, width === "58mm" ? 58 : 80);
  const { pdf, regular, bold, wrap } = await canvas(sale.reference);
  let page = pdf.addPage([595, 842]),
    y = 812;
  page.drawRectangle({
    x: 40,
    y: 814,
    width: 515,
    height: 6,
    color: rgb(1, 0.84, 0.14),
  });
  function next(h: number) {
    if (y - h >= 32) return;
    page = pdf.addPage([595, 842]);
    y = 800;
    page.drawText(sale.reference + "   /   Continued", {
      font: bold,
      size: 9,
      x: 36,
      y,
    });
    y -= 18;
  }
  let index = 0;
  for (const { type, cells, field } of invoiceRows(sale, seller, url)) {
    if (type === "qr") {
      const caption = wrap(cells[1], 515, 10, true);
      next(138 + caption.length * 12);
      const img = await pdf.embedPng(
        await QRCode.toBuffer(cells[0], { width: 480, margin: 4 }),
      );
      page.drawImage(img, { x: 40, y: y - 126, width: 126, height: 126 });
      y -= 138;
      for (const line of caption) {
        page.drawText(line, { x: 40, y, font: bold, size: 10, color: ink });
        y -= 12;
      }
      continue;
    }
    if (field === "items" && (type === "header" || type === "columns")) {
      const line = type === "columns" ? sale.items[index++] : null;
      const left = line ? line.name : cells[0] + " / quantity";
      const right = line ? "INR " + (line.total / 100).toFixed(2) : "Incl. tax";
      const names = wrap(
        left,
        500 - bold.widthOfTextAtSize(right, 11),
        11,
        true,
      );
      const info = line
        ? wrap(
            [
              line.qty + " x INR " + (line.price / 100).toFixed(2),
              "HSN " + cells[1],
              "MRP " + cells[2],
              "Discount " + cells[3],
              "Net " + cells[4],
              "Value " + cells[6],
              "Tax " +
                line.tax / 100 +
                "% (" +
                (line.tax_amount / 100).toFixed(2) +
                ")",
            ].join("   ·   "),
            515,
            9,
          )
        : [];
      next(names.length * 14 + info.length * 11 + (line ? 4 : 45));
      if (!line) {
        page.drawLine({
          start: { x: 40, y },
          end: { x: 555, y },
          thickness: 0.7,
          color: rgb(0.75, 0.78, 0.8),
        });
        y -= 5;
      }
      page.drawText(right, {
        font: bold,
        x: 555 - bold.widthOfTextAtSize(right, 11),
        y: y - 11,
        size: 11,
      });
      for (const s of names) {
        page.drawText(s, {
          font: bold,
          x: 40,
          y: y - 11,
          size: 11,
          color: ink,
        });
        y -= 14;
      }
      for (const s of info) {
        page.drawText(s, {
          font: regular,
          x: 40,
          y: y - 9,
          size: 9,
          color: muted,
        });
        y -= 11;
      }
      y -= 4;
      continue;
    }
    if (type === "name") cells.push("INVOICE");
    const table = type === "columns" || type === "header",
      heavy = ["header", "name", "heading", "accent"].includes(type),
      font = heavy ? bold : regular;
    const size =
      type === "name"
        ? 17
        : field === "net"
          ? 14
          : type === "accent"
            ? 11
            : table
              ? 8
              : type === "note"
                ? 8.5
                : 9;
    const widths =
      cells.length === 1
        ? [523]
        : type === "name"
          ? [412, 111]
          : cells.length === 2
            ? [292, 231]
            : cells.length === 6
              ? [61, 128, 92, 88, 70, 84]
              : [52, 111, 80, 70, 70, 55, 85];
    const parts = cells.map((c, i) => wrap(c, widths[i] - 12, size, heavy)),
      h =
        Math.max(...parts.map((p) => p.length)) * (size + 2) + (heavy ? 7 : 4);
    next(h + (type === "heading" ? 20 : 0));
    if (type === "heading" || type === "accent" || type === "header")
      page.drawLine({
        start: { x: 36, y },
        end: { x: 559, y },
        color: rgb(0.75, 0.78, 0.8),
        thickness: 0.65,
      });
    let x = 36;
    parts.forEach((lines, i) => {
      lines.forEach((s, n) =>
        page.drawText(s, {
          x: i ? x + widths[i] - 6 - font.widthOfTextAtSize(s, size) : x + 6,
          y: y - size - (heavy ? 2.5 : 1) - n * (size + 2),
          size,
          font,
          color: type === "note" ? muted : ink,
        }),
      );
      x += widths[i];
    });
    y -= h;
  }
  return Buffer.from(await pdf.save());
}
async function rollPdf(
  sale: Sale,
  seller: { name: string; brand: any },
  url: string,
  width: 58 | 80,
) {
  const { pdf, bold, regular, wrap } = await canvas(sale.reference);
  const w = (width * 72) / 25.4,
    margin = width === 58 ? 12 : 14,
    area = w - 2 * margin;
  type Line = {
    text: string;
    size: number;
    right?: string;
    strong: boolean;
    center?: boolean;
    rule?: boolean;
    qr?: boolean;
    height: number;
  };
  const lines: Line[] = [];
  for (const row of rollRows(invoiceRows(sale, seller, url))) {
    const { type, cells } = row;
    const strong = ["heading", "accent", "name"].includes(type),
      center =
        type === "heading" ||
        type === "name" ||
        ["address", "registration", "footer"].includes(row.field || "");
    if (type === "qr") {
      lines.push({
        text: cells[0],
        size: 0,
        strong: false,
        qr: true,
        height: 105,
      });
      lines.push({
        text: cells[1],
        size: 8,
        strong: true,
        center: true,
        height: 12,
      });
      continue;
    }
    const size =
      (width === 58 ? 8 : 9) +
      (type === "name" ? 3 : type === "accent" ? 1 : 0);
    const font = strong ? bold : regular;
    const [left, right] = cells;
    const parts = wrap(left, area, size, strong),
      values = right ? wrap(right, area, size, strong) : [];
    const fits =
      parts.length === 1 &&
      values.length === 1 &&
      font.widthOfTextAtSize(parts[0] + "   " + values[0], size) < area;
    for (const [i, text] of parts.entries())
      lines.push({
        text,
        right: fits ? values[0] : undefined,
        center,
        strong,
        rule: i === 0 && strong && type !== "name",
        size,
        height: size + (i === 0 && strong ? 8 : 3),
      });
    if (!fits)
      for (const value of values)
        lines.push({ text: "", right: value, strong, size, height: size + 3 });
  }
  let i = 0;
  while (i < lines.length) {
    let end = i,
      h = 24;
    while (end < lines.length && h + lines[end].height < 13500)
      h += lines[end++].height;
    const page = pdf.addPage([w, h]);
    let y = h - 10;
    for (const l of lines.slice(i, end)) {
      if (l.qr) {
        const img = await pdf.embedPng(
          await QRCode.toBuffer(l.text, { width: 460, margin: 4 }),
        );
        page.drawImage(img, {
          x: (w - 102) / 2,
          y: y - 104,
          width: 102,
          height: 102,
        });
        y -= l.height;
        continue;
      }
      const font = l.strong ? bold : regular;
      if (l.rule)
        page.drawLine({
          start: { x: margin, y: y - 1 },
          end: { x: w - margin, y: y - 1 },
          thickness: 0.65,
        });
      y -= l.height;
      if (l.text)
        page.drawText(l.text, {
          font,
          size: l.size,
          x: l.center
            ? (w - font.widthOfTextAtSize(l.text, l.size)) / 2
            : margin,
          y: y + 2,
        });
      if (l.right)
        page.drawText(l.right, {
          font,
          size: l.size,
          x: w - margin - font.widthOfTextAtSize(l.right, l.size),
          y: y + 2,
        });
    }
    i = end;
  }
  return Buffer.from(await pdf.save());
}
