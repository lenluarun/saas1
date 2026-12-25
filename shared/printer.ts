import { invoiceRows, rollRows } from "./invoice";
import type { Sale } from "./model";

// Generate identical printer commands for web and native receipt exports.
export function printerJob(sale: Sale, t: {name: string; brand: any}, urlText: string, width: string) {
  const seller = sale.seller || t,
    enc = new TextEncoder();
  const url = enc.encode(urlText),
    length = url.length + 3;
  const bytes: number[] = [27, 64];
  const write = (text: string) => bytes.push(...enc.encode(text + "\n"));
  for (const row of rollRows(
    invoiceRows(sale, seller, urlText),
  )) {
    if (row.type !== "qr") {
      const heavy = ["name", "heading", "accent"].includes(row.type),
        columns = width === "58mm" ? 32 : 48;
      bytes.push(27, 97, row.type === "name" ? 1 : 0, 27, 69, heavy ? 1 : 0);
      const [l, r] = row.cells.map((s) =>
        s.replace(/₹/g, "INR ").replace(/[^ -~]/g, " "),
      );
      if (heavy) write("-".repeat(columns));
      const wrap = (s: string) => {
        for (let i = 0; i < s.length; i += columns)
          write(s.slice(i, i + columns));
      };
      if (r && l.length + r.length + 1 <= columns)
        write(l + r.padStart(columns - l.length));
      else {
        wrap(l);
        if (r) wrap(r.padStart(columns));
      }
      bytes.push(27, 69, 0);
    } else {
      bytes.push(
        27,
        97,
        1,
        29,
        40,
        107,
        4,
        0,
        49,
        65,
        50,
        0,
        29,
        40,
        107,
        3,
        0,
        49,
        67,
        width === "58mm" ? 3 : 4,
        29,
        40,
        107,
        length % 256,
        Math.floor(length / 256),
        49,
        80,
        48,
        ...url,
        29,
        40,
        107,
        3,
        0,
        49,
        81,
        48,
        10,
      );
    }
  }
  bytes.push(10, 10, 10, 29, 86, 0);
  return Uint8Array.from(bytes);
}
