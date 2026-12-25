import QRCode from "qrcode";
import { strToU8, zipSync } from "fflate";
import { itemQR, money, type Product } from "../shared/model";

export type QRFormat = "png" | "svg" | "label" | "pdf" | "all";

function filename(p: Product) {
  return p.sku.replace(/[^\p{L}\p{N}_-]+/gu, "-").slice(0, 70) || "product";
}

// Chromium schedules HTMLCanvasElement.toBlob on idle frames. In a
// background tab a 50-product archive can wait for 100 separate idle tasks.
// Export each lossless PNG from its in-memory bitmap instead.
function png(c: HTMLCanvasElement) {
  const url = c.toDataURL("image/png");
  if (!url.startsWith("data:image/png;base64,"))
    throw Error("Could not create a PNG.");
  const binary = atob(url.slice(url.indexOf(",") + 1));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function label(p: Product, qr: HTMLCanvasElement) {
  const c = document.createElement("canvas");
  c.width = 800;
  c.height = 400;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, 800, 400);
  ctx.strokeStyle = "#b6b6b6";
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, 798, 398);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(qr, 6, 12, 376, 376);
  ctx.fillStyle = "#111";
  ctx.font = "bold 34px sans-serif";
  const lines: string[] = [];
  let line = "";
  for (const char of p.name) {
    if (ctx.measureText(line + char).width > 385) {
      lines.push(line);
      line = "";
    }
    line += char;
  }
  if (line) lines.push(line);
  lines
    .slice(0, 3)
    .forEach((s, i) =>
      ctx.fillText(
        i === 2 && lines.length > 3 ? s.slice(0, -1) + "…" : s,
        386,
        65 + i * 40,
        385,
      ),
    );
  ctx.font = "bold 46px sans-serif";
  ctx.fillText(money(p.price) + " / " + p.unit, 386, 225, 390);
  ctx.fillStyle = "#383838";
  ctx.font = "28px sans-serif";
  ctx.fillText("SKU " + p.sku, 386, 295, 385);
  ctx.fillText(p.barcode, 386, 345, 385);
  return c;
}

export async function createQRFile(
  products: Product[],
  format: QRFormat,
  progress: (done: number) => void,
  signal: AbortSignal,
) {
  if (!products.length) throw Error("Choose at least one item.");
  const files: Record<string, Uint8Array> = {};
  const all = format === "all";
  const pdf =
    all || format === "pdf"
      ? await (await import("pdf-lib")).PDFDocument.create()
      : null;
  const single = products.length === 1;
  const prefix = single ? filename(products[0]) : "inventory";
  const options = { margin: 4, errorCorrectionLevel: "M" as const };
  for (const [i, p] of products.entries()) {
    signal.throwIfAborted();
    const id = String(i + 1).padStart(4, "0") + "-" + filename(p);
    const value = itemQR(p);
    if (all || format === "svg") {
      const svg = await QRCode.toString(value, {
        ...options,
        type: "svg",
        width: 1024,
      });
      if (single && !all)
        return {
          name: prefix + "-qr.svg",
          blob: new Blob([svg], { type: "image/svg+xml" }),
        };
      files["SVG/" + id + ".svg"] = strToU8(svg);
    }
    if (format !== "svg") {
      const qr = await QRCode.toCanvas(value, { ...options, width: 1024 });
      if (all || format === "png") {
        const bytes = png(qr);
        if (single && !all)
          return {
            name: prefix + "-qr.png",
            blob: new Blob([bytes], { type: "image/png" }),
          };
        files["PNG/" + id + ".png"] = bytes;
      }
      if (pdf || format === "label") {
        const bytes = png(label(p, qr));
        if (single && format === "label")
          return {
            name: prefix + "-label.png",
            blob: new Blob([bytes], { type: "image/png" }),
          };
        if (all || format === "label") files["Labels/" + id + ".png"] = bytes;
        if (pdf) {
          // 3 columns by 8 rows on A4, with space for printer margins.
          const cell = i % 24;
          if (!cell) pdf.addPage([595.28, 841.89]);
          pdf.getPage(Math.floor(i / 24)).drawImage(await pdf.embedPng(bytes), {
            x: 18 + (cell % 3) * 187,
            y: 712 - Math.floor(cell / 3) * 96,
            width: 185,
            height: 92.5,
          });
        }
      }
      qr.width = 0;
    }
    progress(i + 1);
    if (i % 3 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
  }
  if (pdf) {
    const bytes = new Uint8Array(await pdf.save());
    if (!all)
      return {
        name: prefix + "-qr-labels.pdf",
        blob: new Blob([bytes], { type: "application/pdf" }),
      };
    files["QR-labels.pdf"] = bytes;
  }
  if (all) {
    const { inventoryBlob } = await import("./inventoryFiles");
    for (const type of ["csv", "xlsx", "json"]) {
      signal.throwIfAborted();
      files["inventory." + type] = new Uint8Array(
        await (await inventoryBlob(products, type)).arrayBuffer(),
      );
    }
  }
  signal.throwIfAborted();
  const zip = new Uint8Array(zipSync(files, { level: 0 }));
  return {
    name: prefix + "-qr-" + format + ".zip",
    blob: new Blob([zip], { type: "application/zip" }),
  };
}
