import { receiptText } from "./receiptText";
import fontkit from "@pdf-lib/fontkit";
import { dm400, dm700 } from "./receipt-fonts";
import { passDate, passQR, ticketNumber } from "../shared/tickets";
import { PDFDocument, rgb } from "pdf-lib";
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
  native = false,
) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(s.reference);
  pdf.registerFontkit(fontkit);
  const regular = await pdf.embedFont(dm400),
    bold = await pdf.embedFont(dm700);
  const { clean, fit, draw, measure } = await receiptText(
    pdf,
    regular,
    bold,
    native
      ? [
          seller.name,
          seller.brand.address,
          seller.brand.taxId,
          s.reference,
          s.customer,
          seller.brand.taxSystem,
          ...s.payments.map((p) => p.method),
          status,
          date,
          caption,
          notes,
          ...s.items.map((i) => i.name),
        ].join(" ")
      : "",
  );
  const amount = (n: number) => "₹" + (n / 100).toFixed(2);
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
    const width = 510 - measure(font, clean(right), size);
    let text = clean(left);
    do {
      next(size + 8);
      const end = fit(text, font, size, width, 110);
      draw(page, text.slice(0, end), {
        font,
        x: 40,
        y,
        size,
        color: rgb(0.07, 0.11, 0.15),
      });
      if (right)
        draw(page, clean(right), {
          font,
          x: 555 - measure(font, clean(right), size),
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
    color: gold,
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

import { receiptRows, invoiceRows, labels, inr } from "../shared/invoice";
const ink = rgb(0.06, 0.12, 0.19),
  muted = rgb(0.28, 0.34, 0.4),
  gold = rgb(1, 0.85, 0.18);
async function canvas(title: string, sample = "") {
  const pdf = await PDFDocument.create();
  pdf.setTitle(title);
  pdf.registerFontkit(fontkit);
  const regular = await pdf.embedFont(dm400),
    bold = await pdf.embedFont(dm700),
    { clean, fit, draw, measure } = await receiptText(
      pdf,
      regular,
      bold,
      sample,
    );
  function wrap(value: string, width: number, size: number, strong = false) {
    const font = strong ? bold : regular,
      lines: string[] = [];
    let text = clean(value);
    do {
      let i = fit(text, font, size, width, Math.ceil((width / size) * 5));
      if (i < text.length && text.lastIndexOf(" ", i) > i * 0.58)
        i = text.lastIndexOf(" ", i);
      lines.push(text.slice(0, i));
      text = text.slice(i).trimStart();
    } while (text);
    return lines;
  }
  return { pdf, regular, bold, wrap, draw, measure };
}
export async function ticketPdf(r: any, code: string) {
  const { pdf, regular, bold, wrap } = await canvas("Admission ticket");
  // Lay out all lines before placing the QR. Long venue and holder names
  // expand this single pass without entering the code's quiet zone.
  const width = 280,
    black = rgb(0, 0, 0),
    rows: { text: string; size: number; heavy: boolean; baseline: number }[] =
      [];
  let top = 56;
  function line(text: string, size = 14, heavy = false) {
    if (!text) return;
    for (const part of wrap(text, width - 26, size, heavy)) {
      top += size;
      rows.push({ text: part, size, heavy, baseline: top });
      top += 7;
    }
  }
  const when = passDate(r.starts_at);
  line(r.name, 16, true);
  line([r.tier, r.venue].filter(Boolean).join(" · "));
  line(when.day + " · Admit " + r.admit);
  line(when.time, 11);
  line(r.holder || "Guest");
  line(code.length <= 20 ? code : ticketNumber(r.id), 14, true);
  const count = QRCode.create(code, passQR(code)).modules.size;
  const side = Math.min(280, (206 * (count + 8)) / count);
  const qrTop = top;
  top += side;
  line("Present at entry.");
  const height = top + 12;
  const page = pdf.addPage([width, height]);
  page.drawSvgPath(
    "M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z M13 5v2 M13 11v2 M13 17v2",
    {
      x: width / 2 - 13,
      y: height - 27,
      scale: 26 / 24,
      borderWidth: 2,
      borderColor: black,
    },
  );
  for (const r of rows) {
    const font = r.heavy ? bold : regular;
    page.drawText(r.text, {
      font,
      size: r.size,
      x: (width - font.widthOfTextAtSize(r.text, r.size)) / 2,
      y: height - r.baseline,
      color: black,
    });
  }
  const image = await pdf.embedPng(
    await QRCode.toBuffer(code, {
      margin: 4,
      scale: Math.max(6, Math.ceil(700 / (count + 8))),
      ...passQR(code),
    }),
  );
  page.drawImage(image, {
    x: (width - side) / 2,
    y: height - qrTop - side,
    width: side,
    height: side,
  });
  return Buffer.from(await pdf.save());
}
export async function receiptPdf(
  sale: Sale,
  seller: { name: string; brand: any },
  url: string,
  width = "A4",
  native = false,
) {
  const rows = invoiceRows(sale, seller, url);
  const sample = native ? rows.flatMap((row) => row.cells).join(" ") : "";
  if (width === "58mm" || width === "80mm")
    return rollPdf(sale, seller, rows, width === "58mm" ? 58 : 80, sample);
  const { pdf, regular, bold, wrap, draw, measure } = await canvas(
    sale.reference,
    sample,
  );
  let page = pdf.addPage([595, 842]),
    y = 812;
  page.drawRectangle({
    x: 40,
    y: 814,
    width: 515,
    height: 6,
    color: gold,
  });
  function next(h: number) {
    if (y - h >= 32) return;
    page = pdf.addPage([595, 842]);
    y = 800;
    draw(page, sale.reference + "   /   Continued", {
      font: bold,
      size: 9,
      x: 36,
      y,
    });
    y -= 18;
  }
  let index = 0;
  for (const { type, cells, field } of rows) {
    if (type === "qr") {
      const caption = wrap(cells[1], 515, 10, true);
      next(138 + caption.length * 12);
      const img = await pdf.embedPng(
        await QRCode.toBuffer(cells[0], { width: 480, margin: 4 }),
      );
      page.drawImage(img, { x: 40, y: y - 126, width: 126, height: 126 });
      y -= 138;
      for (const line of caption) {
        draw(page, line, { x: 40, y, font: bold, size: 10, color: ink });
        y -= 12;
      }
      continue;
    }
    if (field === "items" && (type === "header" || type === "columns")) {
      const line = type === "columns" ? sale.items[index++] : null;
      const left = line ? line.name : cells[0] + " / quantity";
      const right = line ? "₹" + (line.total / 100).toFixed(2) : "Incl. tax";
      const names = wrap(left, 500 - measure(bold, right, 11), 11, true);
      const info = line
        ? wrap(
            [
              line.qty + " x ₹" + (line.price / 100).toFixed(2),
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
      draw(page, right, {
        font: bold,
        x: 555 - measure(bold, right, 11),
        y: y - 11,
        size: 11,
      });
      for (const s of names) {
        draw(page, s, {
          font: bold,
          x: 40,
          y: y - 11,
          size: 11,
          color: ink,
        });
        y -= 14;
      }
      for (const s of info) {
        draw(page, s, {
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
        draw(page, s, {
          x: i ? x + widths[i] - 6 - measure(font, s, size) : x + 6,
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
  invoice: ReturnType<typeof invoiceRows>,
  width: 58 | 80,
  sample: string,
) {
  const { pdf, bold, regular, wrap, draw, measure } = await canvas(
    sale.reference,
    sample,
  );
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
    solid?: boolean;
    muted?: boolean;
    height: number;
  };
  const lines: Line[] = [];
  const rows = receiptRows(invoice, true);
  let item = 0;
  for (const [index, row] of rows.entries()) {
    const { type, cells, field } = row;
    const strong = ["heading", "accent", "name"].includes(type);
    const meta = [
      "address",
      "registration",
      "legal",
      "food",
      "supply",
      "footer",
      "reference",
      "order",
      "counter",
      "customer",
      "ship",
      "phone",
    ].includes(field || "");
    const center = type === "heading" || type === "name" || meta;
    const size = (width === 58 ? 9 : 9.75) + (type === "name" ? 1.5 : 0);
    const detailSize = width === 58 ? 8.5 : 9;
    const next = rows[index + 1];
    if (
      field === "title" &&
      next?.field === "reference" &&
      next.cells[0].startsWith(labels.reference + "  ")
    ) {
      const title =
        seller.brand.invoice?.fields?.find(
          (f: { key: string }) => f.key === "title",
        )?.label || labels.title;
      pair(title + " #" + sale.reference, "", size, true, true, true);
      if (sale.status !== "Completed")
        pair(sale.status, "", detailSize, false, true, false);
      continue;
    }
    if (
      field === "reference" &&
      rows[index - 1]?.field === "title" &&
      cells[0].startsWith(labels.reference + "  ")
    ) {
      pair(cells[1], "", detailSize, false, true, false, true);
      continue;
    }
    if (field === "items" && type === "columns") {
      const product = sale.items[item++];
      pair(product.name, inr(product.total), size, false, false, false);
      const details = [
        product.regular && product.regular > product.price
          ? "MRP " + inr(product.regular)
          : "",
        [
          product.hsn ? "HSN " + product.hsn : "",
          product.qty + " × " + inr(product.price),
          "Tax " + product.tax / 100 + "% · " + inr(product.tax_amount),
        ]
          .filter(Boolean)
          .join(" · "),
        Number(cells[3]) > 0
          ? "Item discount ₹" +
            cells[3] +
            " · Net ₹" +
            cells[4] +
            " · Value ₹" +
            cells[6]
          : "",
      ];
      for (const d of details.filter(Boolean))
        pair(d, "", detailSize, false, false, false, true);
      continue;
    }
    if (field === "items" && type === "header") {
      pair(cells[0], "", size, true, false, true);
      continue;
    }
    if (meta) {
      const value =
        field === "customer" && cells[0] === labels.customer
          ? cells[1]
          : cells.join(" · ");
      pair(value, "", detailSize, strong, true, false, !strong);
      continue;
    }
    if (type === "qr") {
      lines.push({
        text: cells[0],
        size: 0,
        strong: false,
        qr: true,
        height: 111,
      });
      for (const text of wrap(cells[1], area, 9))
        lines.push({ text, size: 9, strong: false, center: true, height: 13 });
      continue;
    }
    pair(
      cells[0],
      cells[1] || "",
      type === "note" ? detailSize : size,
      strong,
      center,
      strong && type !== "name",
      type === "note",
    );
  }
  function pair(
    left: string,
    right: string,
    size: number,
    strong: boolean,
    center: boolean,
    rule: boolean,
    muted = false,
  ) {
    const leading = Math.ceil(size * 1.45);
    const font = strong ? bold : regular;

    const parts = wrap(left, area, size, strong),
      values = right ? wrap(right, area - 1, size, true) : [];
    const fits =
      parts.length === 1 &&
      values.length === 1 &&
      measure(font, parts[0], size) + measure(bold, values[0], size) + 7 < area;
    for (const [i, text] of parts.entries())
      lines.push({
        text,
        right: fits ? values[0] : undefined,
        center,
        strong,
        rule: i === 0 && rule,
        solid: strong && !!right,
        muted,
        size,
        height: leading + (i === 0 && rule ? 10 : 0),
      });
    if (!fits)
      for (const value of values)
        lines.push({
          text: "",
          right: value,
          strong: true,
          size,
          height: leading,
        });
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
          start: { x: margin, y: y - 5 },
          end: { x: w - margin, y: y - 5 },
          thickness: 0.55,
          dashArray: l.solid ? undefined : [2, 2],
          color: rgb(0.65, 0.65, 0.65),
        });
      y -= l.height;
      if (l.text)
        draw(page, l.text, {
          font,
          size: l.size,
          color: l.muted ? rgb(0.36, 0.39, 0.34) : rgb(0.13, 0.14, 0.12),
          x: l.center ? (w - measure(font, l.text, l.size)) / 2 : margin,
          y: y + 2,
        });
      if (l.right)
        draw(page, l.right, {
          font: bold,
          size: l.size,
          x: w - margin - measure(bold, l.right, l.size),
          y: y + 2,
        });
    }
    i = end;
  }
  return Buffer.from(await pdf.save());
}
