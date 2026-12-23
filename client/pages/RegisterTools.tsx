import { useEffect, useRef, useState } from "react";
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
export function CameraItem({
  add,
  onCode,
}: {
  add?: (p: Product) => void;
  onCode?: (value: string) => void;
}) {
  const { d, close } = useWS(),
    video = useRef<HTMLVideoElement>(null),
    [mode, M] = useState("Auto"),
    [code, C] = useState(""),
    [error, E] = useState(""),
    [on, O] = useState(false);
  const accept = useRef<(s: string) => boolean>(() => false);
  accept.current = (s) => {
    if (!s.trim()) return false;
    if (onCode) {
      onCode(mode !== "Barcode" && s.startsWith("item:") ? s.slice(5) : s);
      return true;
    }
    const p = d.products.find(
      (p) =>
        p.barcode === s ||
        (mode !== "Barcode" && itemQR(p) === s) ||
        (mode !== "QR" && p.sku === s),
    );
    if (!p) {
      E("No matching item");
      return false;
    }
    if (p.stock <= 0) {
      E("Item out of stock");
      return false;
    }
    add?.(p);
    close();
    return true;
  };
  useEffect(() => {
    if (!on) return;
    let stop: (() => void) | undefined,
      closed = false,
      done = false;
    import("@zxing/browser")
      .then(async ({ BrowserMultiFormatReader }) => {
        if (closed) return;
        const c = await new BrowserMultiFormatReader().decodeFromConstraints(
          { video: { facingMode: "environment" } },
          video.current!,
          (result) => {
            if (result && !done && !closed) {
              const text = result.getText();
              const qr = result.getBarcodeFormat() === 11;
              if (mode !== "Auto" && (mode === "QR") !== qr) return;
              done = accept.current(text);
            }
          },
        );
        stop = () => c.stop();
        if (closed) stop();
      })
      .catch((e) => {
        if (!closed) {
          E(e.message);
          O(false);
        }
      });
    return () => {
      closed = true;
      stop?.();
    };
  }, [on, mode]);
  return (
    <>
      <h2>Scan an item</h2>
      <div className="form">
        <label>
          Code type
          <select value={mode} onChange={(e) => M(e.target.value)}>
            <option value="Auto">Auto · barcode or QR</option>
            <option>Barcode</option>
            <option>QR</option>
          </select>
        </label>
        <video
          ref={video}
          muted
          playsInline
          style={{ display: on ? "block" : "none", width: "100%" }}
        />
        <button className="btn" onClick={() => O(!on)}>
          {on ? "Stop camera" : "Start camera"}
        </button>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            accept.current(code.trim());
          }}
        >
          <label>
            Scan or enter value
            <input autoFocus value={code} onChange={(e) => C(e.target.value)} />
          </label>
          <button className="btn primary">
            {onCode ? "Use code" : "Add item"}
          </button>
        </form>
        {error && <p className="error">{error}</p>}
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
