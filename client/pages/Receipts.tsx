import { DebitAdjustment, Returns } from "./Returns";
import { passDate, passQR } from "../../shared/tickets";
import {
  rollRows,
  receiptRows,
  defaultFields,
  type Field,
  savings,
  invoiceRows,
} from "../../shared/invoice";
import { Share } from "./Share";
import { labels } from "../../shared/invoice";
import { Publisher } from "../Publisher";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import {
  ArrowDown,
  ArrowUp,
  Download,
  GripVertical,
  Printer,
  ReceiptText,
  Save,
  Ticket,
} from "lucide-react";
import { api } from "../offline";
import { download, Head, Loading, Mark, useWS, Status } from "../ui";
import { money, type Sale } from "../../shared/model";
export function QR({
  value,
  size = 132,
  pass = false,
}: {
  value: string;
  size?: number;
  pass?: boolean;
}) {
  const [img, I] = useState("");
  useEffect(() => {
    let live = true;
    QRCode.toDataURL(value, {
      width: size * 4,
      margin: 4,
      ...(pass ? passQR(value) : { errorCorrectionLevel: "M" as const }),
    }).then((v) => {
      if (live) I(v);
    });
    return () => {
      live = false;
    };
  }, [value, size, pass]);
  return img ? (
    <img
      width={size}
      height={size}
      className="qr"
      alt="Scannable QR code"
      src={img}
    />
  ) : null;
}
// Measure at the printable width, independent of the modal or phone viewport.
// A fixed page length used to split short bills and leave an empty tail.
function useReceiptPage(width: string) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const article = ref.current;
    if (!article) return;
    const style = document.createElement("style");
    document.head.appendChild(style);
    function measure() {
      if (!article || !style.isConnected) return;
      let size = "A4";
      if (width === "58mm" || width === "80mm") {
        const copy = article.cloneNode(true) as HTMLElement;
        copy.setAttribute("aria-hidden", "true");
        copy.style.cssText =
          "position:fixed;visibility:hidden;top:0;left:0;pointer-events:none;border:0;padding:1mm;width:calc(" +
          width +
          " - 6mm)";
        document.body.appendChild(copy);
        const height = Math.ceil(
          (copy.getBoundingClientRect().height * 25.4) / 96,
        );
        copy.remove();
        size = width + " " + Math.min(4700, height + 9) + "mm";
      }
      style.textContent = "@media print{@page{size:" + size + ";margin:3mm}}";
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(article);
    document.fonts.ready.then(measure);
    return () => {
      observer.disconnect();
      style.remove();
    };
  }, [width]);
  return ref;
}

export function Paper({
  sale,
  tenant,
  token,
  blocks,
  width = "A4",
}: {
  sale: Sale;
  tenant: any;
  token?: string;
  blocks: string[];
  width?: string;
}) {
  const paper = useReceiptPage(width);
  tenant = sale.seller || tenant;
  const raw = invoiceRows(
    sale,
    tenant,
    token ? location.origin + "/r/" + token : "",
  );
  const rows = receiptRows(raw, width !== "A4");
  const format = (v: number) => money(v, 2, tenant.brand.currency || "INR");
  const compact = width !== "A4";
  const combined = rows.findIndex(
    (r, i) =>
      r.field === "title" &&
      rows[i + 1]?.field === "reference" &&
      rows[i + 1].cells[0].startsWith(labels.reference + "  "),
  );
  const customTitle = tenant.brand.invoice?.fields?.find(
    (x: Field) => x.key === "title",
  )?.label;
  const taxLabels = rows.find(
    (r) => r.field === "breakdown" && r.type === "header",
  )?.cells;
  const isPreview = sale.status === "Preview";
  let item = 0;
  return (
    <article
      ref={paper}
      className="paper printarea taxpaper"
      data-page={width}
      style={{
        borderTopColor: tenant.brand.primary,
        maxWidth: compact ? width : "100%",
        margin: "auto",
      }}
    >
      {rows.map(({ type, cells, field }, i) => {
        if (type === "qr")
          return (
            <div key={i} className="qrblock">
              <QR value={cells[0]} size={128} />
              <small>{cells[1]}</small>
            </div>
          );
        if (field === "store")
          return (
            <header key={i}>
              {tenant.brand.logo ? (
                <img className="printlogo" src={tenant.brand.logo} alt="" />
              ) : (
                <ReceiptText size={24} />
              )}
              <h2>{cells[0]}</h2>
            </header>
          );
        if (
          ["address", "registration", "legal", "food", "supply"].includes(
            field || "",
          )
        )
          return (
            <header key={i}>
              <p>{cells.join("  ")}</p>
            </header>
          );
        if (i === combined)
          return (
            <header key={i}>
              <hr />
              <strong>
                {customTitle || labels.title}
                {isPreview ? " · Preview" : " #" + sale.reference}
              </strong>
              {!isPreview && sale.status !== "Completed" && (
                <p>{sale.status}</p>
              )}
            </header>
          );
        if (field === "reference" && combined >= 0 && i === combined + 1)
          return (
            <header key={i}>
              <p>{cells[1]}</p>
            </header>
          );
        if (
          [
            "order",
            "customer",
            "ship",
            "counter",
            "phone",
            "reference",
          ].includes(field || "")
        )
          return (
            <header key={i}>
              <p>
                {field === "customer" && cells[0] === labels.customer
                  ? cells[1]
                  : cells.join(" · ")}
              </p>
            </header>
          );
        if (field === "footer") return <footer key={i}>{cells[0]}</footer>;
        if (field === "items" && type === "columns") {
          const line = sale.items[item++];
          return (
            <div className="receiptline" key={i}>
              <div>
                {line.name}
                {line.regular && line.regular > line.price ? (
                  <small>
                    MRP <s>{format(line.regular)}</s>
                  </small>
                ) : null}
                <small>
                  {line.hsn ? "HSN " + line.hsn + " · " : ""}
                  {line.qty} × {format(line.price)} · Tax{" "}
                  {(line.tax / 100).toFixed(2)}% · {format(line.tax_amount)}
                </small>
                {Number(cells[3]) > 0 && (
                  <small>
                    Item discount ₹{cells[3]} · Net ₹{cells[4]} · Value ₹
                    {cells[6]}
                  </small>
                )}
              </div>
              <b>{format(line.total)}</b>
            </div>
          );
        }
        if (field === "items" && type === "header")
          return (
            <div key={i}>
              <hr />
              <strong>{cells[0]}</strong>
            </div>
          );
        if (field === "payment" && type === "line")
          return (
            <div className="receiptline" key={i}>
              <span>{cells[0]}</span>
              <b>{cells[1]}</b>
            </div>
          );
        if (type === "heading")
          return (
            <header key={i}>
              <hr />
              <strong>{cells[0]}</strong>
            </header>
          );
        if (type === "note") return <small key={i}>{cells[0]}</small>;
        if (cells.length > 2)
          return (
            <div
              className={
                "taxrow row-" +
                (type === "header" && cells[0] === "Total" ? "sum" : type)
              }
              key={i}
              style={{
                gridTemplateColumns:
                  "repeat(" + cells.length + ",minmax(0,1fr))",
              }}
            >
              {cells.map((x, k) => (
                <span key={k} data-label={taxLabels?.[k]}>
                  {x}
                </span>
              ))}
            </div>
          );
        return (
          <div
            key={i}
            className={"receiptline " + (type === "accent" ? "total" : "")}
          >
            <span>{cells[0]}</span>
            <b>{cells[1]}</b>
          </div>
        );
      })}
    </article>
  );
}
function escpos(sale: Sale, t: any, token: string, width: string) {
  const seller = sale.seller || t,
    brand = seller.brand,
    enc = new TextEncoder();
  const format = (value: number) => money(value, 2, brand.currency || "INR");
  const url = enc.encode(location.origin + "/r/" + token),
    length = url.length + 3;
  const bytes: number[] = [27, 64];
  const write = (text: string) => bytes.push(...enc.encode(text + "\n"));
  for (const row of rollRows(
    invoiceRows(sale, seller, location.origin + "/r/" + token),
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
  download(
    sale.reference + ".bin",
    new Blob([Uint8Array.from(bytes)], { type: "application/octet-stream" }),
  );
}
export function ReceiptView({
  sale,
  token: provided,
  phone,
  contactEmail,
  initialWidth = "80mm",
}: {
  initialWidth?: string;
  sale: Sale;
  token?: string;
  phone?: string;
  contactEmail?: string;
}) {
  const { d, act, notice, close } = useWS(),
    [token, T] = useState(provided || ""),
    [error, E] = useState(""),
    [width, W] = useState(initialWidth),
    [confirm, C] = useState(false),
    member = d.customers.find((c) => c.id === sale.customer_id);
  useEffect(() => {
    if (!provided)
      api("/tokens/receipt/" + sale.id)
        .then((r) => T(r.token))
        .catch((e) => E(e.message));
  }, [sale.id]);
  return (
    <>
      <h2>Transaction details</h2>
      <div className="receiptbar">
        <Status s={sale.status} />
        <select
          aria-label="Paper size"
          value={width}
          onChange={(e) => W(e.target.value)}
        >
          <option>58mm</option>
          <option>80mm</option>
          <option>A4</option>
        </select>
      </div>

      <Paper
        sale={sale}
        tenant={d.tenant}
        token={token}
        width={width}
        blocks={sale.seller?.brand.template || d.template}
      />
      {error && <p className="error">{error}</p>}
      <div className="actions wrap">
        <button
          className="btn primary"
          disabled={!token}
          onClick={() => window.print()}
        >
          <Printer size={15} />
          Print / PDF
        </button>
        <button
          className="btn"
          disabled={!token}
          onClick={() => escpos(sale, d.tenant, token, width)}
        >
          ESC/POS
        </button>
        {!d.itemReturns &&
          sale.status !== "Refunded" &&
          sale.channel === "Retail POS" &&
          ["owner", "cashier"].includes(d.user.role) && (
            <button
              className="btn"
              onClick={async () => {
                if (!confirm) {
                  C(true);
                  return;
                }
                try {
                  await act("refund", { id: sale.id });
                  close();
                  notice("Refund recorded and inventory restored");
                } catch (e) {
                  E((e as Error).message);
                }
              }}
            >
              {confirm ? "Confirm full refund" : "Refund"}
            </button>
          )}
      </div>
      {d.itemReturns &&
        sale.status !== "Refunded" &&
        sale.channel === "Retail POS" &&
        ["owner", "cashier"].includes(d.user.role) && <Returns sale={sale} />}
      {d.itemReturns &&
        sale.status !== "Refunded" &&
        sale.channel === "Retail POS" &&
        d.user.role === "owner" && <DebitAdjustment sale={sale} />}
      {token && (
        <Share
          path={"receipt/" + token}
          reference={sale.reference}
          key={sale.id}
          invoice={sale}
          status={sale.status}
          seller={sale.seller?.name || d.tenant.name}
          phone={phone || member?.phone}
          email={contactEmail || member?.email}
          width={width}
          saved={savings(sale)}
          saleId={sale.id}
        />
      )}
    </>
  );
}
export function ReceiptStudio() {
  const { d, refresh, notice } = useWS(),
    brand = d.tenant.brand,
    owner = d.user.role === "owner";
  const [fields, setFields] = useState<Field[]>(
      () => brand.invoice?.fields || defaultFields(brand.template),
    ),
    [info, setInfo] = useState<Record<string, string>>(brand.invoice || {}),
    [width, W] = useState("A4"),
    [token, T] = useState(""),
    [busy, B] = useState(false);
  const invoice = { ...info, fields },
    tenant = { ...d.tenant, brand: { ...brand, invoice } },
    sale = d.sales[0];
  useEffect(() => {
    if (sale)
      api("/tokens/receipt/" + sale.id)
        .then((r) => T(r.token))
        .catch(() => {});
  }, [sale?.id]);
  const change = (i: number, delta: Partial<Field>) =>
    setFields(fields.map((v, j) => (i === j ? { ...v, ...delta } : v)));
  const move = (i: number, n: number) => {
    const copy = [...fields];
    copy.splice(n, 0, ...copy.splice(i, 1));
    setFields(copy);
  };
  async function save() {
    B(true);
    try {
      await api("/settings", { name: tenant.name, brand: tenant.brand });
      await refresh();
      notice("Invoice layout saved for new sales");
    } catch (e: any) {
      notice(e.message);
    } finally {
      B(false);
    }
  }
  return (
    <>
      <Head
        title="Receipt studio"
        sub="Customize new POS invoices. Existing bills keep their original layout."
      >
        {owner && (
          <button className="btn primary" disabled={busy} onClick={save}>
            <Save size={16} />
            Save template
          </button>
        )}
      </Head>
      <div className="twocol invstudio">
        <section className="card pad">
          {!owner && <p>Only the owner can change the invoice layout.</p>}
          <fieldset
            disabled={!owner}
            style={{ border: 0, minWidth: 0, padding: 0 }}
          >
            <details open>
              <summary>Business & legal details</summary>
              <div className="form mt">
                {Object.entries({
                  legal: "Company legal name",
                  cin: "CIN",
                  fssai: "FSSAI",
                  place: "Place of supply and state code",
                  store: "Store code",
                  pos: "POS ID",
                  support: "Customer care phone / email",
                }).map(([k, label]) => (
                  <label key={k}>
                    {label}
                    <input
                      value={info[k] || ""}
                      onChange={(e) =>
                        setInfo({ ...info, [k]: e.target.value })
                      }
                    />
                  </label>
                ))}
                <label>
                  Terms & conditions
                  <textarea
                    rows={3}
                    value={info.terms || ""}
                    maxLength={700}
                    onChange={(e) =>
                      setInfo({ ...info, terms: e.target.value })
                    }
                  />
                </label>
                <small>
                  Change store name, GSTIN, address and footer in Settings →
                  Branding.
                </small>
              </div>
            </details>
            <h3 className="mt">Invoice rows</h3>
            <p className="muted">
              Edit labels, reorder or hide rows. Keep all legally required
              details visible.
            </p>
            {fields.map((f, i) => (
              <div className="invfield" key={i}>
                <input
                  type="checkbox"
                  checked={!f.hidden}
                  aria-label={"Show " + f.label}
                  onChange={(e) => change(i, { hidden: !e.target.checked })}
                />
                <input
                  aria-label={"Label " + (i + 1)}
                  value={f.label}
                  maxLength={120}
                  onChange={(e) => change(i, { label: e.target.value })}
                />
                <button
                  className="iconbtn"
                  aria-label={"Move up " + f.label}
                  disabled={!i}
                  onClick={() => move(i, i - 1)}
                >
                  <ArrowUp size={15} />
                </button>
                <button
                  className="iconbtn"
                  aria-label={"Move down " + f.label}
                  disabled={i === fields.length - 1}
                  onClick={() => move(i, i + 1)}
                >
                  <ArrowDown size={15} />
                </button>
                {f.key === "custom" && (
                  <button
                    className="btn"
                    onClick={() => setFields(fields.filter((_, n) => n !== i))}
                  >
                    Remove
                  </button>
                )}
              </div>
            ))}
            <div className="actions wrap mt">
              <button
                className="btn"
                disabled={fields.length >= 60}
                onClick={() =>
                  setFields([
                    ...fields,
                    { key: "custom", label: "Custom text" },
                  ])
                }
              >
                Add text row
              </button>
              <button
                className="btn"
                onClick={() => {
                  if (confirm("Restore the default row order and labels?"))
                    setFields(defaultFields());
                }}
              >
                Reset rows
              </button>
            </div>
          </fieldset>
        </section>
        <section className="card pad">
          <div className="receiptbar">
            <h2>Print preview</h2>
            <select value={width} onChange={(e) => W(e.target.value)}>
              <option>80mm</option>
              <option>58mm</option>
              <option>A4</option>
            </select>
          </div>
          <div
            style={{
              maxWidth: width === "58mm" ? 250 : width === "80mm" ? 330 : 570,
              margin: "auto",
            }}
          >
            <Paper
              width={width}
              tenant={tenant}
              sale={
                sale
                  ? { ...sale, seller: tenant }
                  : {
                      id: "PREVIEW",
                      reference: "SAMPLE-001",
                      customer: "Sample customer",
                      customer_id: null,
                      created_at: new Date().toISOString(),
                      cashier: d.user.name,
                      channel: "Retail POS",
                      items: [
                        {
                          name: "Sample item",
                          qty: 1,
                          price: 10000,
                          regular: 12000,
                          tax: 1800,
                          discount: 0,
                          tax_amount: 1800,
                          total: 11800,
                          product_id: "sample",
                        },
                      ],
                      total: 11800,
                      status: "Preview",
                      subtotal: 10000,
                      tax: 1800,
                      discount: 0,
                      payments: [{ method: "UPI", amount: 11800 }],
                    }
              }
              blocks={d.template}
              token={token || "preview"}
            />
          </div>
        </section>
      </div>
    </>
  );
}
export function PublicView({ type, token }: { type: string; token: string }) {
  const [data, D] = useState<any>(),
    [error, E] = useState(""),
    [value, V] = useState(""),
    [mode, M] = useState(""),
    [msg, G] = useState(""),
    [width, W] = useState("A4");
  useEffect(() => {
    if (type === "pass")
      api("/public/pass", { token })
        .then(D)
        .catch((e) => E(e.message));
    else
      api("/public/" + (type === "r" ? "receipt" : "order") + "/" + token)
        .then(D)
        .catch((e) => E(e.message));
  }, [type, token]);
  if (type === "pass")
    return (
      <main className="public">
        <div className="card pad text-center printarea classic-pass">
          <Ticket size={26} />
          <h1>{data?.name || "Entry pass"}</h1>
          {data && (
            <>
              <p>
                {data.tier} · {data.venue}
              </p>
              <p>
                {passDate(data.starts_at).day} · Admit {data.admit}
              </p>
              <small>{passDate(data.starts_at).time}</small>
              <strong>{data.number}</strong>
            </>
          )}
          {data?.used ? (
            <p>Already checked in</p>
          ) : (
            data && <QR value={data.code || token} size={280} pass />
          )}
          {error && <p className="error">{error}</p>}
          {!data?.used && !error && <p>Present at entry.</p>}
          <button className="btn noprint" onClick={() => window.print()}>
            Print pass
          </button>
          {data && !data.used && (
            <a
              className="btn noprint"
              href={"/api/public/ticket/" + token + "/pdf"}
              download
            >
              Download ticket PDF
            </a>
          )}
          <Publisher />
        </div>
      </main>
    );
  if (error && !data)
    return (
      <main className="public">
        <div className="card pad">
          <h2>Unable to open link</h2>
          <p>{error}</p>
        </div>
      </main>
    );
  if (!data) return <Loading />;
  return (
    <main className="public">
      {type === "track" ? (
        <div className="card pad">
          <h2>Order {data.reference}</h2>
          <p>Tracking {data.tracking}</p>
          <Status s={data.status} />
        </div>
      ) : (
        <>
          <Paper
            sale={data.sale}
            tenant={data.tenant}
            token={token}
            width={width}
            blocks={data.template}
          />
          <div className="actions wrap">
            <select
              aria-label="Receipt width"
              value={width}
              onChange={(e) => W(e.target.value)}
            >
              <option>A4</option>
              <option>58mm</option>
              <option>80mm</option>
            </select>

            <button className="btn" onClick={() => print()}>
              <Printer size={14} />
              Print / PDF
            </button>
            <a
              className="btn"
              href={"/api/public/receipt/" + token + "/pdf?width=" + width}
              download
            >
              Download PDF
            </a>
            <b>
              {data.sale.status === "Refunded"
                ? "Refunded"
                : data.sale.refundTotal
                  ? "Partially refunded"
                  : "Paid"}
            </b>
            <button className="btn" onClick={() => M("claim")}>
              Claim points
            </button>
            <button className="btn" onClick={() => M("return")}>
              Request return
            </button>
          </div>
          {mode && (
            <form
              className="form"
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await api("/public/receipt/" + token, {
                    action: mode,
                    phone: value,
                    reason: value,
                  });
                  G(
                    mode === "claim"
                      ? "Loyalty points credited"
                      : "Return requested",
                  );
                  M("");
                  E("");
                } catch (err) {
                  E((err as Error).message);
                }
              }}
            >
              <label>
                {mode === "claim"
                  ? "Loyalty account phone"
                  : "Reason for return"}
                <input
                  required
                  value={value}
                  onChange={(e) => V(e.target.value)}
                />
              </label>
              <button className="btn primary">Submit</button>
            </form>
          )}
          {msg && <p>{msg}</p>}
          {error && <p className="error">{error}</p>}
        </>
      )}
      <Publisher />
    </main>
  );
}
