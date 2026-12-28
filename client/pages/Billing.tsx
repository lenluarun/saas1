import {
  Agreements,
  ListingEditor,
  type Listing,
  Review,
  UpiSettings,
} from "./Platform";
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

import { businessDate as today, plusDays, type BillDoc, type Bill } from "../../shared/billing";
import { BillingDesk } from "./BillingDesk";
const format = (v: number, c: string) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: c }).format(
    v / 100,
  );
function PrintBill({
  canPay = false,
  received = 0,
  doc,
  refno,
  tenant,
}: {
  canPay?: boolean;
  received?: number;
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
          <small>{doc.title==="Quotation"?"Valid until":"Due"}</small>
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
      {received>0 && <div className="billtotal">
        <div>Received <b>{format(received,doc.currency)}</b></div>
        <strong>Balance due <b>{format(s.total-received,doc.currency)}</b></strong>
      </div>}
      {doc.notes && <p className="billnotes">{doc.notes}</p>}
      {doc.payment && (
        <div className="payqr">
          <QR value={doc.payment} size={108} />
          <div>
            <b>{canPay && s.total > 0 ? "Scan to pay" : "View digital bill"}</b>
            <small>{format(s.total-received, doc.currency)}</small>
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
    [quote,Q]=useState(false),
    [operation,op]=useState(""),
    [tab,T]=useState("Invoices"),
    [doc, D] = useState<BillDoc | null>(null),
    [selected, S] = useState<Bill | null>(null),
    [busy, B] = useState(false),
    [err, E] = useState("");
  function edit(b?:Bill,asQuote=false,copy?:BillDoc) {
    Q(asQuote);
    op(crypto.randomUUID());
    S(b || null);
    E("");
    D(
      copy ? {...structuredClone(copy),date:today(),due:plusDays(today(),asQuote?14:0),
          title:asQuote?"Quotation":"Invoice",payment:"",merchantUpi:!asQuote&&!!d.tenant.brand.upi,
          coupon:"",couponPercent:0} : b
        ? structuredClone(b.document)
        : {
            title: asQuote?"Quotation":"Invoice",
            customer: "",
            address: "",
            date: today(),
            due: plusDays(today(),asQuote?14:0),
            currency: d.tenant.brand.currency || "INR",
            template: "Grid",
            items: [{ label: "", quantity: 1, price: 0, tax: 0 }],
            notes: d.tenant.brand.footer || "",
            payment: "",
            merchantUpi: !asQuote && !!d.tenant.brand.upi,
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
      if(quote){
        await api("/studio/quotes",{id:operation,document:doc});
        notice("Quotation saved");
        T("Quotations"); D(null); S(null);
        return;
      }
      const row = await api("/studio/bills", {
        operation,
        id: selected?.id,
        version: selected?.version || 0,
        document: doc,
      });
      S(row);
      op(crypto.randomUUID());
      // The database can normalize whitespace and reorder JSON fields.
      D((current) => (current === doc ? row.document : current));
      notice("Bill saved");
    } catch (e) {
      E((e as Error).message);
    } finally {
      B(false);
    }
  }
  if(!doc) return <BillingDesk tab={tab} select={T} edit={edit}
    printQuote={q=><PrintBill doc={q.document} refno={q.reference} tenant={d.tenant}/>}/>;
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
        title={quote?"New quotation":selected ? "Edit bill" : "New bill"}
        sub={
          selected
            ? selected.reference
            : quote?"Prepare an estimate without allocating an invoice number.":"Build an invoice and preview changes as you type."
        }
      >
        <button
          className="btn" disabled={busy}
          onClick={() => {
            D(null);
            S(null);
          }}
        >
          <ArrowLeft size={14} />
          {quote?"All quotations":"All bills"}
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
          {quote?"Save quotation":"Save bill"}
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
          <h2>{quote?"Quotation details":"Bill details"}</h2>
          {!!d.customers.length && <label>Use saved customer
            <select value="" onChange={e=>{
              const c=d.customers.find(x=>x.id===e.target.value);
              if(c)D({...doc,customer:c.name,address:""});
            }}><option value="">Choose from customers</option>
              {d.customers.map(c=><option key={c.id} value={c.id}>{c.name} · {c.phone}</option>)}
            </select>
          </label>}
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
              readOnly={quote}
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
                {k === "date" ? "Issue date" : quote?"Valid until":"Due date"}
                <input
                  required
                  type="date"
                  value={doc[k]}
                  onChange={(e) => update(k, e.target.value)}
                />
              </label>
            ))}
          </div>
          <div className="ledger-actions" aria-label="Date shortcuts">
            {[0,7,14,30,60].map(days=><button type="button" className="btn mini" key={days}
              disabled={!doc.date} onClick={()=>update("due",plusDays(doc.date,days))}>
              {days?days+" days":"Same day"}</button>)}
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
          {!!d.products.length && <label>Add from inventory
            <select value="" disabled={doc.items.length>=80} onChange={e=>{
              const p=d.products.find(x=>x.id===e.target.value);
              if(!p)return;
              const row={label:p.name,price:p.price,tax:p.tax/100,quantity:1};
              const first=doc.items[0];
              update("items",doc.items.length===1&&!first.label&&!first.price?[row]:[...doc.items,row]);
            }}>
              <option value="">Choose a product</option>
              {d.products.map(p=><option value={p.id} key={p.id}>{p.name} · {p.sku}</option>)}
            </select><small>Copies the current price and tax. Use Point of sale for stock deductions.</small>
          </label>}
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
            disabled={doc.items.length>=80}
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
          {!quote && d.tenant.brand.upi && (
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
          {!quote && !doc.merchantUpi && (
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
export function BookingOffice() {
  const { d, go, modal, refresh, close } = useWS(),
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
  const fullOwner =
    d.user.role === "owner" &&
    (d.user.department || "all") === "all" &&
    !(d.user as any).support;
  useEffect(() => {
    load();
    const interval = setInterval(() => {
      if (!document.hidden) void load();
    }, 15000);
    return () => clearInterval(interval);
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
      {fullOwner && (
        <>
          <UpiSettings
            base="/studio"
            settings={(d.tenant as any).event_upi}
            done={async () => {
              await refresh();
            }}
          />
          <Agreements />
        </>
      )}
      <section className="card">
        <CardHead title="Event listings" />
        {list.map((r) => (
          <div className="listrow" key={r.id}>
            <div>
              <b>{r.name}</b>
              <small>
                {r.venue} · {r.published ? "Published" : "Private"}
              </small>
              {r.published && (
                <a href={"/e/" + r.slug} target="_blank" rel="noreferrer">
                  /e/{r.slug} ↗
                </a>
              )}
              {r.tiers?.map((t) => (
                <small key={t.name}>
                  {t.name} · {t.sold} issued · {t.held} held · {t.available}{" "}
                  passes left
                </small>
              ))}
            </div>
            <button
              className="btn"
              onClick={() =>
                modal(
                  <ListingEditor
                    currency={d.tenant.brand.currency || "INR"}
                    r={r}
                    done={async () => {
                      await load();
                      close();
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
                    <td>
                      {r.provider} · {r.state}
                      {fullOwner && (
                        <Review row={r} base="/studio" done={load} />
                      )}
                    </td>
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
            received={data.collected||0}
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
