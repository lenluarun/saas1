import { useState, useRef, useEffect } from "react";
import { Download } from "lucide-react";
import type { Product } from "../shared/model";
import type { QRFormat } from "./qrFiles";
import { download, useWS } from "./ui";

type Scope = "all" | "filtered" | "selected";
export function QRDownloads({
  single,
  filtered = [],
  selected = [],
}: {
  single?: Product;
  filtered?: Product[];
  selected?: Product[];
}) {
  const { d } = useWS();
  const [scope, setScope] = useState<Scope>(
    selected.length ? "selected" : "all",
  );
  const [progress, setProgress] = useState<number | null>(null),
    [message, setMessage] = useState("");
  const job = useRef<AbortController | null>(null);
  useEffect(() => () => job.current?.abort(), []);
  const products = single
    ? [single]
    : scope === "all"
      ? d.products
      : scope === "filtered"
        ? filtered
        : selected;
  const busy = progress !== null;
  const formats: [QRFormat, string][] = [
    ["all", "Download everything · ZIP"],
    ["pdf", "Print-ready labels · PDF"],
    ["png", "QR codes · PNG"],
    ["svg", "QR codes · SVG"],
    ["label", "Price labels · PNG"],
  ];
  async function save(format: QRFormat) {
    if (job.current) return;
    const ctrl = new AbortController();
    job.current = ctrl;
    setProgress(0);
    setMessage("");
    try {
      const { createQRFile } = await import("./qrFiles");
      const file = await createQRFile(
        products,
        format,
        setProgress,
        ctrl.signal,
      );
      if (!ctrl.signal.aborted) {
        download(file.name, file.blob);
        setMessage("Download ready · " + file.name);
      }
    } catch (error) {
      if (!ctrl.signal.aborted) setMessage((error as Error).message);
    } finally {
      job.current = null;
      setProgress(null);
    }
  }
  return (
    <div className="form qr-downloads">
      {!single && (
        <>
          <h2>Download inventory QR codes</h2>
          <label>
            Include
            <select
              disabled={busy}
              value={scope}
              onChange={(e) => setScope(e.target.value as Scope)}
            >
              <option value="all">All inventory ({d.products.length})</option>
              <option value="filtered" disabled={!filtered.length}>
                Current results ({filtered.length})
              </option>
              <option value="selected" disabled={!selected.length}>
                Selected items ({selected.length})
              </option>
            </select>
          </label>
        </>
      )}
      <p className="muted">
        Labels show the selling price before tax. The full ZIP includes QR
        images, price labels, an A4 PDF and inventory data in Excel, CSV and
        JSON.
      </p>
      {formats.map(([key, title]) => (
        <button
          key={key}
          className={"btn" + (key === "all" ? " primary" : "")}
          disabled={busy || !products.length}
          onClick={() => save(key)}
        >
          <Download size={15} />
          {title}
          {products.length > 1 && ["png", "svg", "label"].includes(key)
            ? " ZIP"
            : ""}
        </button>
      ))}
      {busy && (
        <>
          <progress
            aria-label="Preparing files"
            max={products.length}
            value={progress!}
          />
          <button className="btn" onClick={() => job.current?.abort()}>
            Cancel download
          </button>
        </>
      )}
      <small role="status">
        {busy ? "Preparing " + progress + " of " + products.length : message}
      </small>
    </div>
  );
}
