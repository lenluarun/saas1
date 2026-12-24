import { Share } from "./Share";
import {
  billAmount,
  invoiceSummary,
  upiUri,
  type InvoiceLine as Line,
} from "../../shared/model";
import { Publisher } from "../Publisher";
import { useEffect, useState } from "react";
import {
  Plus,
  Printer,
  Save,
  Trash2,
  ArrowLeft,
  ArrowUpRight,
  FileText,
  Check,
  Ticket,
} from "lucide-react";
import { api } from "../offline";
import { Head, CardHead, useWS, Empty } from "../ui";
import { QR } from "./Receipts";

type BillDoc = {
  title: string;
  customer: string;
  address: string;
  date: string;
  due: string;
  currency: string;
  template: "Grid" | "Ledger" | "Minimal";
  items: Line[];
  notes: string;
  payment: string;
  merchantUpi?: boolean;
  coupon?: string;
  couponPercent?: number;
};
type Bill = {
  token?: string;
  paid_at?: string;
  id: string;
  reference: string;
  version: number;
  document: BillDoc;
  total: number;
};
const today = () => new Date().toISOString().slice(0, 10);
const format = (v: number, c: string) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: c }).format(
    v / 100,
  );
function PrintBill({
  canPay = false,
  doc,
  refno,
  tenant,
}: {
  canPay?: boolean;
  doc: BillDoc;
  refno: string;
  tenant: any;
}) {
  const s = billAmount(doc.items, doc.couponPercent);
  return (
    <article
      className={"billpaper printarea bill-" + doc.template.toLowerCase()}
    >
      <header>
        <div>
          <small>{tenant.name}</small>
          <h2>{doc.title || "Invoice"}</h2>
        </div>
        <strong>{refno}</strong>
      </header>
      <section className="billparties">
        <div>
          <small>Bill to</small>
          <b>{doc.customer || "Customer name"}</b>
          <p>{doc.address}</p>
        </div>
        <div>
          <small>Issued</small>
          <b>{doc.date}</b>
          <small>Due</small>
          <b>{doc.due}</b>
        </div>
      </section>
      <table>
        <thead>
          <tr>
            <th>Item</th>
            <th>Qty</th>
            <th>Tax</th>
            <th>Amount</th>
          </tr>
        </thead>
        <tbody>
          {doc.items.map((l, i) => (
            <tr key={i}>
              <td>
                {l.label || "Item description"}
                <small>
                  {format(l.price, doc.currency)} / unit{" "}
                  {l.discount ? " · " + l.discount + "% off" : ""}
                </small>
              </td>
              <td>{l.quantity}</td>
              <td>{l.tax}%</td>
              <td>{format(s.items[i].total, doc.currency)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="billtotal">
        {invoiceSummary(
          { ...s, coupon: doc.coupon },
          tenant.brand.taxSystem || "Tax",
        ).map(([label, amount]) =>
          label === "Total" ? (
            <strong key={label}>
              {label} <b>{format(amount, doc.currency)}</b>
            </strong>
          ) : (
            <div key={label}>
              {label} <b>{format(amount, doc.currency)}</b>
            </div>
          ),
        )}
      </div>
      {doc.notes && <p className="billnotes">{doc.notes}</p>}
      {doc.payment && (
        <div className="payqr">
          <QR value={doc.payment} size={108} />
          <div>
            <b>{canPay && s.total > 0 ? "Scan to pay" : "View digital bill"}</b>
            <small>{format(s.total, doc.currency)}</small>
          </div>
        </div>
      )}
      <footer>
        {tenant.brand.address}
        {tenant.brand.taxId && " · Tax ID " + tenant.brand.taxId}
        <Publisher />
      </footer>
    </article>
  );
}
export function Billing() {
  const { d, notice } = useWS(),
    [bills, L] = useState<Bill[]>([]),
    [doc, D] = useState<BillDoc | null>(null),
    [selected, S] = useState<Bill | null>(null),
    [busy, B] = useState(false),
    [err, E] = useState("");
  const load = () =>
    api("/studio/bills")
      .then(L)
      .catch((e) => E(e.message));
  useEffect(() => {
    load();
  }, []);
  function edit(b?: Bill) {
    S(b || null);
    E("");
    D(
      b
        ? structuredClone(b.document)
        : {
            title: "Invoice",
            customer: "",
            address: "",
            date: today(),
            due: today(),
            currency: d.tenant.brand.currency || "INR",
            template: "Grid",
            items: [{ label: "", quantity: 1, price: 0, tax: 0 }],
            notes: d.tenant.brand.footer || "",
            payment: "",
            merchantUpi: !!d.tenant.brand.upi,
          },
    );
  }
  function update<K extends keyof BillDoc>(key: K, v: BillDoc[K]) {
    D((old) => (old ? { ...old, [key]: v } : old));
  }
  function item(i: number, patch: Partial<Line>) {
    if (doc)
      update(
        "items",
        doc.items.map((l, n) => (i === n ? { ...l, ...patch } : l)),
      );
  }
  async function save() {
    if (!doc) return;
    B(true);
    E("");
    try {
      const row = await api("/studio/bills", {
        id: selected?.id,
        version: selected?.version || 0,
        document: doc,
      });
      S(row);
      // The database can normalize whitespace and reorder JSON fields.
      D((current) => (current === doc ? row.document : current));
      await load();
      notice("Bill saved");
    } catch (e) {
      E((e as Error).message);
    } finally {
      B(false);
    }
  }
  if (!doc)
    return (
      <>
        <Head
          title="Bill generator"
          sub="Create, edit and print customer invoices with a payment QR."
        >
          <button className="btn primary" onClick={() => edit()}>
            <Plus size={16} />
            New bill
          </button>
        </Head>
        <section className="card">
          <CardHead
            title="Saved bills"
            sub="Open a bill to edit its details or print a copy."
          />
          {err && <p className="error pad">{err}</p>}
          {bills.length ? (
            <div className="scrolltable">
              <table>
                <thead>
                  <tr>
                    <th>Reference</th>
                    <th>Customer</th>
                    <th>Template</th>
                    <th>Total</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {bills.map((b) => (
                    <tr key={b.id}>
                      <td>
                        <b>{b.reference}</b>
                        <small>
                          {b.paid_at ? "Paid" : "Unpaid"} ·{" "}
                          <a href={"/bill/" + b.token}>Digital bill ↗</a>
                        </small>
                      </td>
                      <td>{b.document.customer}</td>
                      <td>{b.document.template}</td>
                      <td>{format(b.total, b.document.currency)}</td>
                      <td>
                        <button
                          className="btn mini"
                          disabled={!!b.paid_at}
                          onClick={() => edit(b)}
                        >
                          Edit bill <ArrowUpRight size={13} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty>
              <FileText />
              Create your first bill.
            </Empty>
          )}
        </section>
      </>
    );
  const saved =
    selected && JSON.stringify(doc) === JSON.stringify(selected.document);
  const percent = saved
    ? doc.couponPercent
    : doc.coupon && doc.coupon === d.tenant.brand.couponCode
      ? d.tenant.brand.couponPercent
      : 0;
  const amount = billAmount(doc.items, percent);
  const destination =
    doc.merchantUpi && !saved && d.tenant.brand.upi
      ? amount.total
        ? upiUri(d.tenant, amount.total)
        : ""
      : doc.payment;
  return (
    <>
      <Head
        title={selected ? "Edit bill" : "New bill"}
        sub={
          selected
            ? selected.reference
            : "Build an invoice and preview changes as you type."
        }
      >
        <button
          className="btn"
          onClick={() => {
            D(null);
            S(null);
          }}
        >
          <ArrowLeft size={14} />
          All bills
        </button>
        <button
          className="btn"
          disabled={
            !selected ||
            JSON.stringify(selected.document) !== JSON.stringify(doc)
          }
          onClick={() => print()}
        >
          <Printer size={14} />
          Print / PDF
        </button>
        <button className="btn primary" form="bill-form" disabled={busy}>
          <Save size={14} />
          Save bill
        </button>
      </Head>
      <div className="editorlayout">
        <form
          id="bill-form"
          className="card pad form"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <h2>Bill details</h2>
          <label>
            Template
            <select
              aria-label="Template"
              value={doc.template}
              onChange={(e) =>
                update("template", e.target.value as BillDoc["template"])
              }
            >
              {["Grid", "Ledger", "Minimal"].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          <label>
            Document title
            <input
              required
              value={doc.title}
              onChange={(e) => update("title", e.target.value)}
            />
          </label>
          <label>
            Customer or business
            <input
              required
              value={doc.customer}
              onChange={(e) => update("customer", e.target.value)}
            />
          </label>
          <label>
            Billing address
            <textarea
              value={doc.address}
              onChange={(e) => update("address", e.target.value)}
            />
          </label>
          <div className="inlinefields">
            {(["date", "due"] as const).map((k) => (
              <label key={k}>
                {k === "date" ? "Issue date" : "Due date"}
                <input
                  required
                  type="date"
                  value={doc[k]}
                  onChange={(e) => update(k, e.target.value)}
                />
              </label>
            ))}
          </div>
          <label>
            Currency
            <select
              value={doc.currency}
              onChange={(e) => update("currency", e.target.value)}
            >
              {["INR"].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          <h2>Line items</h2>
          {doc.items.map((l, i) => (
            <div key={i} className="lineedit">
              <label>
                Description
                <input
                  required
                  value={l.label}
                  onChange={(e) => item(i, { label: e.target.value })}
                />
              </label>
              <label>
                Product discount (%)
                <input
                  type="number"
                  min="0"
                  max="100"
                  step=".01"
                  value={l.discount || 0}
                  onChange={(e) =>
                    item(i, { discount: Number(e.target.value) })
                  }
                />
              </label>
              <div className="inlinefields">
                <label>
                  Quantity
                  <input
                    type="number"
                    min=".001"
                    step=".001"
                    required
                    value={l.quantity}
                    onChange={(e) =>
                      item(i, { quantity: Number(e.target.value) })
                    }
                  />
                </label>
                <label>
                  Unit price
                  <input
                    type="number"
                    min="0"
                    step=".01"
                    required
                    value={l.price / 100}
                    onChange={(e) =>
                      item(i, {
                        price: Math.round(Number(e.target.value) * 100),
                      })
                    }
                  />
                </label>
                <label>
                  Tax %
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step=".01"
                    required
                    value={l.tax}
                    onChange={(e) => item(i, { tax: Number(e.target.value) })}
                  />
                </label>
                <button
                  type="button"
                  className="icon"
                  aria-label="Remove item"
                  disabled={doc.items.length === 1}
                  onClick={() =>
                    update(
                      "items",
                      doc.items.filter((_, n) => n !== i),
                    )
                  }
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          ))}
          <button
            className="btn"
            type="button"
            onClick={() =>
              update("items", [
                ...doc.items,
                { label: "", price: 0, quantity: 1, tax: 0 },
              ])
            }
          >
            <Plus size={14} />
            Add line
          </button>
          {d.tenant.brand.couponCode && (
            <label>
              Coupon code
              <input
                value={doc.coupon || ""}
                onChange={(e) => update("coupon", e.target.value.toUpperCase())}
              />
            </label>
          )}
          {d.tenant.brand.upi && (
            <label className="check">
              <input
                type="checkbox"
                checked={!!doc.merchantUpi}
                onChange={(e) =>
                  D({ ...doc, merchantUpi: e.target.checked, payment: "" })
                }
              />
              Use merchant UPI · {d.tenant.brand.upi}
            </label>
          )}
          {!doc.merchantUpi && (
            <label>
              Payment QR destination
              <input
                placeholder="https://… or upi://pay?pa=…"
                value={doc.payment}
                onChange={(e) => update("payment", e.target.value)}
              />
              <small>
                Leave blank to print the digital bill QR after saving. A custom
                QR sends payment directly to the destination entered here.
                {!d.integrations["Digital bills (Razorpay)"] &&
                  " Online payment on digital bills requires Razorpay."}
              </small>
            </label>
          )}
          <label>
            Notes
            <textarea
              value={doc.notes}
              onChange={(e) => update("notes", e.target.value)}
            />
          </label>
          {err && (
            <p className="error" role="alert">
              {err}
            </p>
          )}
        </form>
        <div className="billpreview">
          <PrintBill
            canPay={
              !selected?.paid_at &&
              (!!destination || d.integrations["Digital bills (Razorpay)"])
            }
            doc={{
              ...doc,
              couponPercent: percent,
              payment: selected?.paid_at
                ? ""
                : destination ||
                  (selected?.token
                    ? location.origin + "/bill/" + selected.token
                    : ""),
            }}
            refno={selected?.reference || "DRAFT"}
            tenant={d.tenant}
          />
          {saved && selected?.token && (
            <div className="card pad noprint">
              <Share
                bill={{ id: selected.id, version: selected.version }}
                saved={
                  billAmount(
                    selected.document.items,
                    selected.document.couponPercent,
                  ).discount
                }
                path={"bill/" + selected.token}
                reference={selected.reference}
                key={selected.id}
                invoice={amount}
                status={selected.paid_at ? "Paid" : "Invoice"}
                seller={d.tenant.name}
              />
            </div>
          )}
        </div>
      </div>
    </>
  );
}
type Listing = {
  id: string;
  name: string;
  venue: string;
  published: boolean;
  category: string;
  description: string;
  cover: string;
};
function ListingEditor({ r, done }: { r: Listing; done: () => Promise<void> }) {
  const [poster, Poster] = useState(r.cover || "hall");
  const [err, E] = useState(""),
    { close, notice } = useWS();
  return (
    <>
      <h2>{r.name}</h2>
      <form
        className="form"
        onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          try {
            await api("/studio/listings", {
              id: r.id,
              category: f.get("category"),
              cover: poster,
              description: f.get("description"),
              published: f.has("published"),
            });
            await done();
            close();
            notice("Programme updated");
          } catch (e) {
            E((e as Error).message);
          }
        }}
      >
        <label>
          Category
          <input
            required
            name="category"
            defaultValue={r.category || "Events"}
          />
        </label>
        <label>
          Event description
          <textarea name="description" defaultValue={r.description || ""} />
        </label>
        <label>
          Event poster (PNG, JPEG or WebP, up to 650 KB)
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              if (f.size > 650000) {
                E("Choose an image under 650 KB");
                return;
              }
              const reader = new FileReader();
              reader.onload = () => {
                Poster(String(reader.result));
                E("");
              };
              reader.readAsDataURL(f);
            }}
          />
          {poster.startsWith("data:") && (
            <img width="180" src={poster} alt="Poster preview" />
          )}
        </label>
        <label className="check">
          <input
            type="checkbox"
            name="published"
            defaultChecked={r.published}
          />
          Publish on the booking website
        </label>
        {err && <p className="error">{err}</p>}
        <button className="btn primary">Save listing</button>
      </form>
    </>
  );
}
export function BookingOffice() {
  const { d, go, modal, refresh } = useWS(),
    [list, L] = useState<Listing[]>([]),
    [orders, O] = useState<any[]>([]),
    [err, E] = useState("");
  const load = async () => {
    try {
      const [a, b] = await Promise.all([
        api("/studio/listings"),
        api("/studio/bookings"),
      ]);
      L(a);
      O(b);
    } catch (e) {
      E((e as Error).message);
    }
  };
  useEffect(() => {
    load();
  }, [d.sync]);
  return (
    <>
      <Head
        title="Booking office"
        sub="Publish events and follow online payments and ticket issuance."
      >
        <a className="btn" href="/">
          Public website <ArrowUpRight size={15} />
        </a>
        <button className="btn primary" onClick={() => go("Events")}>
          Manage events
        </button>
      </Head>
      {err && <p className="error">{err}</p>}
      <section className="card">
        <CardHead title="Event listings" />
        {list.map((r) => (
          <div className="listrow" key={r.id}>
            <div>
              <b>{r.name}</b>
              <small>
                {r.venue} · {r.published ? "Published" : "Private"}
              </small>
            </div>
            <button
              className="btn"
              onClick={() =>
                modal(
                  <ListingEditor
                    r={r}
                    done={async () => {
                      await load();
                      void refresh().catch(() => {});
                    }}
                  />,
                )
              }
            >
              Edit listing
            </button>
          </div>
        ))}
        {!list.length && <Empty>Create an event to publish a listing.</Empty>}
      </section>
      <section className="card mt">
        <CardHead
          title="Website bookings"
          sub="A verified payment issues the passes and invoice automatically."
        />
        {orders.length ? (
          <div className="scrolltable">
            <table>
              <thead>
                <tr>
                  <th>Buyer</th>
                  <th>Event</th>
                  <th>Passes</th>
                  <th>Payment</th>
                  <th>Total</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <b>{r.company || r.buyer}</b>
                    </td>
                    <td>{r.name}</td>
                    <td>
                      {r.quantity} × {r.tier}
                    </td>
                    <td>{r.state}</td>
                    <td>{format(r.total, r.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>
            <Ticket size={20} />
            Website bookings will appear here.
          </Empty>
        )}
      </section>
    </>
  );
}

export function DigitalBill({ token }: { token: string }) {
  const [data, D] = useState<any>(),
    [err, E] = useState(""),
    [busy, B] = useState(false);
  useEffect(() => {
    let mounted = true;
    const load = async () => {
      try {
        const b = await api("/public/bill/" + token);
        if (mounted) {
          D(b);
          E("");
        }
      } catch (e) {
        if (mounted) {
          if ((e as any).status === 410) D(null);
          E((e as Error).message);
        }
      }
    };
    void load();
    const timer = setInterval(load, 15000);
    return () => {
      mounted = false;
      clearInterval(timer);
    };
  }, [token]);
  return (
    <main className="public">
      {data && (
        <>
          <PrintBill
            canPay={!data.paid_at && (data.canPay || !!data.document.payment)}
            doc={{
              ...data.document,
              payment:
                data.paid_at || !data.total
                  ? ""
                  : data.document.payment ||
                    (data.canPay ? location.origin + "/bill/" + token : ""),
            }}
            refno={data.reference}
            tenant={data.tenant}
          />
          <strong role="status">
            {data.paid_at
              ? "Paid"
              : !data.total
                ? "No payment due"
                : data.document.payment
                  ? "Confirm direct payment with the merchant."
                  : data.canPay
                    ? "Awaiting payment"
                    : "Contact the merchant for payment options."}
          </strong>
          <a
            className="btn"
            href={"/api/public/bill/" + token + "/pdf"}
            download
          >
            Download PDF
          </a>
          {!data.paid_at && data.document.payment?.startsWith("upi://") && (
            <a className="btn primary" href={data.document.payment}>
              Pay in UPI app
            </a>
          )}
          {data.canPay && !data.document.payment && (
            <button
              className="btn primary"
              disabled={busy}
              onClick={async () => {
                B(true);
                try {
                  const r = await api("/public/bill/" + token + "/pay", {});
                  location.assign(r.url);
                } catch (e) {
                  E((e as Error).message);
                  B(false);
                }
              }}
            >
              Pay {format(data.total, data.document.currency)}
            </button>
          )}
          <button className="btn" onClick={() => print()}>
            Print / PDF
          </button>
        </>
      )}
      {!data && !err && <p>Loading bill…</p>}
      {err && <p role="alert">{err}</p>}
    </main>
  );
}
