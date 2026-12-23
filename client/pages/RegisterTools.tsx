import { ItemCapture } from "../ItemCapture";
import type { CodeMode } from "../CodeReader";
import { useEffect, useState } from "react";
import { api } from "../offline";
import { useWS } from "../ui";
import { QR } from "./Receipts";
import { itemQR, money, type Product } from "../../shared/model";
import { QRDownloads } from "../QRDownloads";
export { itemQR };
export function Codes({ p }: { p: Product }) {
  const { notice } = useWS();
  return (
    <div className="form code-details">
      <h2>{p.name}</h2>
      <strong>
        {money(p.price)} / {p.unit} · {p.sku}
      </strong>
      <QR value={itemQR(p)} size={180} />
      {[p.barcode, itemQR(p)].map((s, i) => (
        <div key={s}>
          <code>{s}</code>{" "}
          <button
            className="btn mini"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(s);
                notice("Copied");
              } catch {
                notice("Select the code and copy it manually");
              }
            }}
          >
            Copy {i ? "QR" : "barcode"}
          </button>
        </div>
      ))}
      <QRDownloads single={p} />
    </div>
  );
}
export function identifyItem(products: Product[], raw: string) {
  const text = raw.trim();
  const code = text.replace(/^item:/, "").trim();
  const match =
    products.find((p) => p.barcode === code) ??
    products.find((p) => p.sku === code) ??
    products.find((p) => p.barcode === text);
  return { code, match };
}
export function CameraItem({
  add,
  onCode,
  onUnknown,
}: {
  add?: (p: Product) => void;
  onCode?: (s: string, p?: Product) => void;
  onUnknown?: (s: string) => void;
}) {
  const { d, close } = useWS();
  const [mode, setMode] = useState<CodeMode>("Auto"),
    [input, setInput] = useState(""),
    [error, setError] = useState(""),
    [unknown, setUnknown] = useState("");
  function accept(raw: string) {
    const { code, match } = identifyItem(d.products, raw);
    setInput(raw.trim());
    setUnknown("");
    setError("");
    if (!code || code.length > 250) {
      setError("Enter a product code between 1 and 250 characters.");
      return;
    }
    if (onCode) {
      onCode(match?.barcode || code, match);
      return;
    }
    if (!match) {
      setError("No matching item in inventory.");
      setUnknown(code);
      return;
    }
    if (match.stock <= 0) {
      setError(match.name + " is out of stock.");
      return;
    }
    add?.(match);
    close();
  }
  return (
    <>
      <h2>{onCode ? "Scan to add or edit" : "Scan an item"}</h2>
      <div className="form">
        <label>
          Code type
          <select
            value={mode}
            onChange={(e) => {
              setMode(e.target.value as CodeMode);
              setError("");
              setUnknown("");
            }}
          >
            <option value="Auto">Auto · barcode or QR</option>
            <option>Barcode</option>
            <option>QR</option>
          </select>
        </label>
        <ItemCapture key={mode} mode={mode} onRead={accept} />
        <form
          className="form"
          onSubmit={(e) => {
            e.preventDefault();
            accept(input);
          }}
        >
          <label>
            Scan or enter value
            <input
              value={input}
              autoComplete="off"
              onChange={(e) => {
                setInput(e.target.value);
                setUnknown("");
                setError("");
              }}
            />
          </label>
          <button className="btn" disabled={!input.trim()}>
            {onCode ? "Use code" : "Add item"}
          </button>
        </form>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {unknown && onUnknown && (
          <button className="btn primary" onClick={() => onUnknown(unknown)}>
            Add new inventory item
          </button>
        )}
      </div>
    </>
  );
}
export function ImportItems() {
  const { act, close, notice } = useWS(),
    [txt, T] = useState(""),
    [err, E] = useState(""),
    [busy, B] = useState(false);
  return (
    <>
      <h2>Import inventory</h2>
      <p>
        Import up to 500 new items. Enter prices in rupees. CSV and Excel need
        name, sku, barcode, price and stock headers. Store codes as text.
      </p>
      <form
        className="form"
        onSubmit={async (e) => {
          e.preventDefault();
          B(true);
          try {
            await act("importProducts", { rows: JSON.parse(txt) });
            notice("Inventory imported");
            close();
          } catch (e) {
            E((e as Error).message);
          } finally {
            B(false);
          }
        }}
      >
        <input
          type="file"
          accept=".json,.csv,.xlsx,application/json"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (f) {
              if (f.size > 1000000) {
                E("File exceeds 1 MB");
                return;
              }
              try {
                B(true);
                E("");
                T("");
                T(await (await import("../inventoryFiles")).readItems(f));
              } catch (e: any) {
                E(e.message);
              } finally {
                B(false);
              }
            }
          }}
        />
        <label>
          JSON preview or paste items
          <textarea
            rows={8}
            value={txt}
            onChange={(e) => T(e.target.value)}
            placeholder={
              '[{"name":"Item","sku":"SKU-1","barcode":"CODE-1","price":99.50,"stock":10}]'
            }
          />
        </label>
        {err && <p className="error">{err}</p>}
        <button className="btn primary" disabled={busy}>
          Import items
        </button>
      </form>
    </>
  );
}
export function Presence() {
  const [rows, R] = useState<any[]>([]);
  useEffect(() => {
    const load = () =>
      api("/presence")
        .then(R)
        .catch(() => {});
    load();
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, []);
  return (
    <section className="card mt">
      <div className="cardhead">
        <h2>Active users</h2>
        <strong>{rows.filter((r) => r.online).length} online</strong>
      </div>
      {rows.map((r) => (
        <div className="listrow" key={r.id}>
          <div>
            <b>{r.name}</b>
            <small>
              {r.role} · Last login{" "}
              {r.last_login
                ? new Date(r.last_login).toLocaleString("en-IN")
                : "—"}
            </small>
          </div>
          <div>
            {r.online ? "Online" : "Offline"}
            <small>
              Last seen{" "}
              {r.last_seen
                ? new Date(r.last_seen).toLocaleTimeString("en-IN")
                : "—"}
            </small>
          </div>
        </div>
      ))}
    </section>
  );
}
