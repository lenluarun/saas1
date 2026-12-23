import type { Product } from "../shared/model";
import Papa from "papaparse";
const fields = [
  "name",
  "sku",
  "barcode",
  "price",
  "stock",
  "regular",
  "category",
  "tax",
  "unit",
  "reorder",
  "symbology",
] as const;
const numeric = new Set(["regular", "price", "stock", "tax", "reorder"]);
export function parseRows(rows: unknown[][]) {
  const names = rows[0]?.map((x) => String(x).trim().toLowerCase()) || [];
  if (
    !rows.length ||
    rows.length > 501 ||
    new Set(names).size !== names.length ||
    !fields.slice(0, 5).every((f) => names.includes(f))
  )
    throw Error(
      "Include unique headers with name, sku, barcode, price and stock, followed by up to 500 rows.",
    );
  return rows.slice(1).map((row, i) => {
    const result: Record<string, string | number> = {};
    for (const field of fields) {
      const cell = row[names.indexOf(field)];
      if (cell == null || String(cell).trim() === "") continue;
      if ((field === "barcode" || field === "sku") && typeof cell !== "string")
        throw Error(
          "Row " +
            (i + 2) +
            ": store identifiers as text to preserve leading zeros.",
        );
      const value = String(cell).trim();
      if (numeric.has(field) && !/^\d+(\.\d{1,3})?$/.test(value))
        throw Error("Check " + field + " on row " + (i + 2));
      result[field] = numeric.has(field) ? Number(value) : value;
    }
    return result;
  });
}
export async function readItems(f: File) {
  if (/\.xlsx$/i.test(f.name))
    return JSON.stringify(
      parseRows(await (await import("read-excel-file/browser")).readSheet(f)),
    );
  if (/\.csv$/i.test(f.name)) {
    const value = Papa.parse<string[]>(await f.text(), {
      skipEmptyLines: "greedy",
    });
    if (value.errors.length)
      throw Error("Check the CSV delimiters and quotation marks");
    return JSON.stringify(parseRows(value.data));
  }
  return f.text();
}
export async function inventoryBlob(products: Product[], format: string) {
  const data = products.map((p) =>
    fields.map((k) =>
      k === "regular"
        ? (p.regular ?? p.price) / 100
        : k === "price" || k === "tax"
          ? p[k] / 100
          : p[k],
    ),
  );
  if (format === "xlsx") {
    const write = (await import("write-excel-file/browser")).default;
    return write([[...fields], ...data]).toBlob();
  }
  return format === "csv"
    ? new Blob(
        [Papa.unparse({ fields: [...fields], data }, { escapeFormulae: true })],
        { type: "text/csv" },
      )
    : new Blob(
        [
          JSON.stringify(
            data.map((row) =>
              Object.fromEntries(fields.map((k, i) => [k, row[i]])),
            ),
            null,
            2,
          ),
        ],
        { type: "application/json" },
      );
}
export async function exportItems(products: Product[], format: string) {
  const blob = await inventoryBlob(products, format);
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = "inventory." + format;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 2000);
}
