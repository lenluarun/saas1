import { Share } from "./Share";
import { invoiceSummary } from "../../shared/model";
import { Publisher } from "../Publisher";
import { useEffect, useState } from "react";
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
export function QR({ value, size = 132 }: { value: string; size?: number }) {
  const [img, I] = useState("");
  useEffect(() => {
    let live = true;
    QRCode.toDataURL(value, {
      width: size * 2,
      margin: 3,
      errorCorrectionLevel: "M",
    }).then((v) => {
      if (live) I(v);
    });
    return () => {
      live = false;
    };
  }, [value, size]);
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
export function Paper({
  sale,
  tenant,
  token,
  blocks,
}: {
  sale: Sale;
  tenant: any;
  token?: string;
  blocks: string[];
}) {
  tenant = sale.seller || tenant;
  const currency = tenant.brand.currency || "INR",
    format = (n: number) => money(n, 2, currency),
    regime = tenant.brand.taxSystem || "Sales tax";
  return (
    <article
      className="paper printarea"
      style={{ borderTopColor: tenant.brand.primary }}
    >
      {blocks.map((b) =>
        b === "Brand" ? (
          <header key={b}>
            {tenant.brand.logo ? (
              <img className="printlogo" src={tenant.brand.logo} alt="" />
            ) : (
              <ReceiptText size={24} />
            )}
            <h2>{tenant.name}</h2>
            <p>{tenant.brand.address}</p>
            {tenant.brand.taxId && <p>Tax ID {tenant.brand.taxId}</p>}
            <hr />
            <strong>Tax invoice #{sale.reference}</strong>
            <p>
              {new Date(sale.created_at).toLocaleString()}
              <br />
              {sale.customer}
            </p>
          </header>
        ) : b === "Items" ? (
          <section key={b}>
            {sale.items.map((l) => (
              <div className="receiptline" key={l.product_id}>
                <div>
                  {l.name}
                  {l.regular && l.regular > l.price ? (
                    <small>
                      Regular <s>{format(l.regular)}</s>
                    </small>
                  ) : null}
                  {!!l.discount && <small>Discount {format(l.discount)}</small>}
                  <small>
                    {l.qty} × {format(l.price)} · Tax {(l.tax / 100).toFixed(2)}
                    % · {format(l.tax_amount)}
                  </small>
                </div>
                <b>{format(l.total)}</b>
              </div>
            ))}
          </section>
        ) : b === "Tax summary" ? (
          <section key={b}>
            <hr />
            {invoiceSummary(sale, regime).map(([l, v]) => (
              <div
                className={"receiptline " + (l === "Total" ? "total" : "")}
                key={l}
              >
                <span>{l}</span>
                <b>{format(Number(v))}</b>
              </div>
            ))}
            {!!sale.points && sale.status !== "Refunded" && (
              <small>Points earned · {sale.points}</small>
            )}
            {sale.payments.map((p) => (
              <div className="receiptline" key={p.method}>
                <small>{p.method}</small>
                <small>{format(p.amount)}</small>
              </div>
            ))}
          </section>
        ) : b === "QR code" ? (
          <div className="qrblock" key={b}>
            {token && (
              <>
                <QR value={location.origin + "/r/" + token} size={94} />
                <small>Digital receipt</small>
              </>
            )}
          </div>
        ) : (
          <footer key={b}>{tenant.brand.footer}</footer>
        ),
      )}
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
  for (const block of brand.template || [
    "Brand",
    "Items",
    "Tax summary",
    "QR code",
    "Footer",
  ]) {
    if (block === "Brand") {
      bytes.push(27, 97, 1);
      write(seller.name);
      write(brand.address || "");
      if (brand.taxId) write("Tax ID " + brand.taxId);
      write("Invoice " + sale.reference);
      write(new Date(sale.created_at).toLocaleString());
      write(sale.customer);
    } else if (block === "Items") {
      bytes.push(27, 97, 0);
      for (const item of sale.items) {
        write(item.name);
        write(
          item.qty + " x " + format(item.price) + "  " + format(item.total),
        );
      }
    } else if (block === "Tax summary") {
      bytes.push(27, 97, 0);
      for (const [label, value] of invoiceSummary(
        sale,
        brand.taxSystem || "Tax",
      ))
        write(label + " " + format(value));
      for (const payment of sale.payments)
        write(payment.method + " " + format(payment.amount));
    } else if (block === "QR code") {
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
    } else if (block === "Footer") {
      bytes.push(27, 97, 1);
      write(brand.footer || "");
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
}: {
  sale: Sale;
  token?: string;
  phone?: string;
  contactEmail?: string;
}) {
  const { d, act, notice, close } = useWS(),
    [token, T] = useState(provided || ""),
    [error, E] = useState(""),
    [width, W] = useState("80mm"),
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
      <style>
        {"@media print{@page{size:" +
          (width === "A4" ? "A4" : width + " 270mm") +
          ";margin:4mm}.paper{width:" +
          (width === "A4" ? "100%" : "100%") +
          "!important}}"}
      </style>
      <Paper
        sale={sale}
        tenant={d.tenant}
        token={token}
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
        {sale.status !== "Refunded" &&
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
      {token && (
        <Share
          path={"receipt/" + token}
          reference={sale.reference}
          total={sale.total}
          seller={sale.seller?.name || d.tenant.name}
          phone={phone || member?.phone}
          email={contactEmail || member?.email}
          saleId={sale.id}
        />
      )}
    </>
  );
}
export function ReceiptStudio() {
  const { d, refresh, notice } = useWS(),
    [blocks, B] = useState(d.template),
    [drag, D] = useState(""),
    [width, W] = useState("80mm"),
    [token, T] = useState("");
  const sale = d.sales[0];
  useEffect(() => {
    if (d.sales[0])
      api("/tokens/receipt/" + d.sales[0].id)
        .then((r) => T(r.token))
        .catch(() => {});
  }, []);
  function move(s: string, to: number) {
    const next = blocks.filter((v) => v !== s);
    next.splice(to, 0, s);
    B(next);
  }
  return (
    <>
      <Head
        title="Receipt studio"
        sub="Arrange receipt sections and preview your print layout."
      >
        <button
          className="btn primary"
          onClick={async () => {
            try {
              await api("/settings", {
                name: d.tenant.name,
                brand: { ...d.tenant.brand, template: blocks },
              });
              await refresh();
              notice("Receipt template saved");
            } catch (e) {
              notice((e as Error).message);
            }
          }}
        >
          <Save size={15} />
          Save template
        </button>
      </Head>
      <div className="twocol">
        <section className="card pad">
          <h2>Receipt sections</h2>
          <p className="muted">Drag to reorder, or use the arrow buttons.</p>
          {blocks.map((b, i) => (
            <div
              className="block"
              key={b}
              draggable
              onDragStart={() => D(b)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => {
                if (drag) move(drag, i);
                D("");
              }}
            >
              <GripVertical size={16} />
              <b>{b}</b>
              <button
                className="icon"
                aria-label={"Move " + b + " up"}
                disabled={!i}
                onClick={() => move(b, i - 1)}
              >
                <ArrowUp size={14} />
              </button>
              <button
                className="icon"
                aria-label={"Move " + b + " down"}
                disabled={i === blocks.length - 1}
                onClick={() => move(b, i + 1)}
              >
                <ArrowDown size={14} />
              </button>
            </div>
          ))}
        </section>
        <section className="previewpaper">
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
              maxWidth: width === "58mm" ? 250 : width === "80mm" ? 330 : 540,
              margin: "auto",
            }}
          >
            {sale ? (
              <Paper
                sale={sale}
                tenant={d.tenant}
                blocks={blocks}
                token={token}
              />
            ) : (
              <p className="muted">
                Complete a sale to preview its receipt here.
              </p>
            )}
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
    [msg, G] = useState("");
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
        <div className="card pad text-center printarea">
          <Ticket />
          <h1>{data?.name || "Entry pass"}</h1>
          {data && (
            <>
              <p>
                {data.venue} · {new Date(data.starts_at).toLocaleString()}
              </p>
              <p>
                {data.tier} · Admit {data.admit}
              </p>
              <strong>{data.number}</strong>
            </>
          )}
          {data?.used ? (
            <p>Already checked in</p>
          ) : (
            <QR value={token} size={230} />
          )}
          {error && <p className="error">{error}</p>}
          {!data?.used && !error && <p>Present this code at the event gate.</p>}
          <button className="btn noprint" onClick={() => window.print()}>
            Print pass
          </button>
          <a
            className="btn noprint"
            href={
              "mailto:?subject=Entry%20pass&body=" +
              encodeURIComponent(
                "Show this private ticket at entry: " + location.href,
              )
            }
          >
            Email ticket
          </a>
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
            blocks={data.template}
          />
          <div className="actions wrap">
            <button className="btn" onClick={() => print()}>
              <Printer size={14} />
              Print / PDF
            </button>
            <a
              className="btn"
              href={"/api/public/receipt/" + token + "/pdf"}
              download
            >
              Download PDF
            </a>
            <b>{data.sale.status === "Refunded" ? "Refunded" : "Paid"}</b>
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
