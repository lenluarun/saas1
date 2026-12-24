import { confirmPdf, recipient, sendWaiting } from "./direct";
import { GuestList } from "./GuestList";
import { ItemCapture } from "../ItemCapture";
import { QRDownloads } from "../QRDownloads";
import { QuestionEditor, TicketFields } from "../TicketForm";
import { passDate, type Question } from "../../shared/tickets";
import { ReplaceCatalog } from "./Enrollment";
import { CameraItem, Codes, ImportItems, identifyItem } from "./RegisterTools";
import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Barcode,
  CalendarDays,
  ChevronDown,
  Download,
  MapPin,
  Package,
  Plus,
  Printer,
  ScanLine,
  Search,
  ShoppingBag,
  Ticket,
  Truck,
  Users,
} from "lucide-react";
import { api } from "../offline";
import {
  CardHead,
  dateLabel,
  Empty,
  Form,
  Head,
  initial,
  Status,
  Thumb,
  useWS,
} from "../ui";
import {
  money,
  type Product,
  type Customer,
  type EventRow,
  type OrderRow,
  type Line,
} from "../../shared/model";
import { QR } from "./Receipts";
export function SearchBox({
  value,
  set,
  hint,
}: {
  value: string;
  set: (s: string) => void;
  hint: string;
}) {
  return (
    <label className="searchfield">
      <Search size={16} />
      <input
        aria-label={hint}
        value={value}
        onChange={(e) => set(e.target.value)}
        placeholder={hint}
      />
    </label>
  );
}
export function ProductForm({ p, code }: { p?: Product; code?: string }) {
  const { act, d, notice } = useWS();
  const barcode = useRef<HTMLInputElement>(null);
  return (
    <Form
      tools={
        <ItemCapture
          startLabel="Scan barcode or QR"
          onRead={(raw) => {
            const { code, match } = identifyItem(d.products, raw);
            if (!code || code.length > 250)
              return notice("Check the scanned product code");
            if (match && match.id !== p?.id)
              return notice(
                "Already assigned to " +
                  match.name +
                  ". Open that product to edit it.",
              );
            if (barcode.current) {
              barcode.current.value = match?.barcode || code;
              barcode.current.scrollIntoView({ block: "nearest" });
              notice("Product code filled");
            }
          }}
        />
      }
      title={p ? "Edit product" : "Add product"}
      label={p ? "Save product" : "Add product"}
      fields={[
        { name: "name", label: "Product name", value: p?.name },
        { name: "sku", label: "SKU", value: p?.sku },
        {
          name: "barcode",
          inputRef: barcode,
          label: "Barcode / QR value",
          value: p?.barcode || code,
        },
        {
          name: "symbology",
          label: "Barcode type",
          options: ["ean13", "upca", "code128"],
          value: p?.symbology || "code128",
        },
        { name: "category", label: "Category", value: p?.category || "Pantry" },
        {
          name: "hsn",
          label: "HSN / SAC",
          value: p?.hsn || "",
          required: false,
        },
        {
          name: "price",
          label:
            "Selling price before tax (" +
            (d.tenant.brand.currency || "INR") +
            ")",
          type: "number",
          step: ".01",
          min: 0,
          value: p ? p.price / 100 : "",
        },
        {
          name: "regular",
          label: "Regular price before tax (INR)",
          type: "number",
          step: ".01",
          min: 0,
          required: false,
          value: p?.regular ? p.regular / 100 : "",
        },
        { name: "unit", label: "Unit", options: ["ea", "kg"], value: p?.unit },
        {
          name: "stock",
          label: "Stock on hand",
          type: "number",
          step: ".001",
          min: 0,
          value: p?.stock || 0,
        },
        {
          name: "reorder",
          label: "Low-stock threshold",
          type: "number",
          min: 0,
          value: p?.reorder ?? 10,
        },
        {
          name: "tax",
          label: "Tax rate (%)",
          type: "number",
          step: ".01",
          min: 0,
          value: (p?.tax || 0) / 100,
        },
        {
          name: "batch",
          label: "Batch / lot",
          value: p?.batch,
          required: false,
        },
        {
          name: "expiry",
          label: "Expiry date",
          type: "date",
          value: p?.expiry?.slice(0, 10),
          required: false,
        },
        {
          name: "promo",
          label: "Promotion",
          options: ["None", "Buy one get one", "Bundle"],
          value:
            p?.promo?.type === "bogo"
              ? "Buy one get one"
              : p?.promo?.type === "bundle"
                ? "Bundle"
                : "None",
        },
        {
          name: "bundleQty",
          label: "Units in bundle",
          type: "number",
          min: 2,
          value: p?.promo?.count || 3,
        },
        {
          name: "bundlePrice",
          label: "Bundle price (" + (d.tenant.brand.currency || "INR") + ")",
          type: "number",
          step: ".01",
          min: 0,
          value: (p?.promo?.price || 0) / 100,
        },
      ]}
      submit={(v) =>
        act("product", {
          ...v,
          id: p?.id,
          previous_stock: p?.stock,
          stock: +v.stock,
          reorder: +v.reorder,
          price: Math.round(v.price * 100),
          regular: Math.round((v.regular || v.price) * 100),
          tax: Math.round(v.tax * 100),
          promo:
            v.promo === "Bundle"
              ? {
                  type: "bundle",
                  count: +v.bundleQty,
                  price: Math.round(v.bundlePrice * 100),
                }
              : v.promo === "Buy one get one"
                ? { type: "bogo" }
                : {},
        })
      }
    />
  );
}
export function BarcodeLabel({ p }: { p: Product }) {
  return (
    <>
      <h2>Product label</h2>
      <div className="labelprint printarea">
        <b>{p.name}</b>
        <span>
          {money(p.price)} / {p.unit}
        </span>
        <img
          alt={p.barcode}
          src={
            "/api/barcode?type=" +
            p.symbology +
            "&value=" +
            encodeURIComponent(p.barcode)
          }
        />
        <QR value={"item:" + p.barcode} size={86} />
        <small>
          {p.sku} · {p.batch}
        </small>
      </div>
      <button className="btn primary" onClick={() => print()}>
        <Printer size={15} />
        Print label
      </button>
      <QRDownloads single={p} />
    </>
  );
}
function StockLots({ p }: { p: Product }) {
  const { act, notice } = useWS(),
    [rows, R] = useState<any[]>([]),
    [err, E] = useState(""),
    [busy, B] = useState(false);
  const load = () =>
    api("/lots/" + p.id)
      .then(R)
      .catch((e) => E(e.message));
  useEffect(() => {
    load();
  }, [p.id]);
  return (
    <>
      <h2>Stock batches</h2>
      <p className="muted">
        {p.name} · {p.sku}
      </p>
      {rows.map((r) => (
        <div className="listrow" key={r.batch}>
          <div>
            <b>{r.batch}</b>
            <small>{r.expiry?.slice(0, 10) || "No expiry"}</small>
          </div>
          <span>
            {Number(r.quantity)} {p.unit}
          </span>
        </div>
      ))}
      <form
        className="form mt"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          const form = e.currentTarget,
            f = Object.fromEntries(new FormData(form));
          B(true);
          try {
            await act("receive", {
              product_id: p.id,
              batch: f.batch,
              expiry: f.expiry || null,
              quantity: Number(f.quantity),
            });
            await load();
            form.reset();
            notice("Stock received");
            E("");
          } catch (e) {
            E((e as Error).message);
          } finally {
            B(false);
          }
        }}
      >
        <label>
          Batch / lot number
          <input name="batch" required />
        </label>
        <label>
          Expiry date
          <input type="date" name="expiry" />
        </label>
        <label>
          Quantity received
          <input
            type="number"
            min={p.unit === "kg" ? ".001" : 1}
            step={p.unit === "kg" ? ".001" : 1}
            name="quantity"
            required
          />
        </label>
        {err && <p className="error">{err}</p>}
        <button className="btn primary" disabled={busy}>
          Receive stock
        </button>
      </form>
    </>
  );
}
export function Inventory() {
  const { d, modal, notice } = useWS(),
    [search, S] = useState(() => {
      const s = sessionStorage.getItem("inventory.search") || "";
      sessionStorage.removeItem("inventory.search");
      return s;
    }),
    [selected, setSelected] = useState<Set<string>>(new Set()),
    [tab, T] = useState("All products");
  const found = d.products.filter(
      (p) =>
        (p.name + p.sku + p.barcode)
          .toLowerCase()
          .includes(search.toLowerCase()) &&
        (tab === "All products" || p.stock <= p.reorder),
    ),
    picked = d.products.filter((p) => selected.has(p.id)),
    checked = found.length > 0 && found.every((p) => selected.has(p.id)),
    edit = ["owner", "manager"].includes(d.user.role);
  function toggle(rows: Product[], value: boolean) {
    setSelected((old) => {
      const next = new Set(old);
      for (const p of rows)
        if (value) next.add(p.id);
        else next.delete(p.id);
      return next;
    });
  }
  return (
    <>
      <Head
        title="Inventory"
        sub="Manage product pricing, stock levels and barcode labels."
      >
        {edit && (
          <button
            className="btn"
            onClick={() =>
              modal(
                <CameraItem
                  onCode={(value, match) =>
                    modal(<ProductForm p={match} code={value} />)
                  }
                />,
              )
            }
          >
            Scan to add or edit
          </button>
        )}
        {d.testCatalog && d.user.role === "owner" && (
          <button className="btn" onClick={() => modal(<ReplaceCatalog />)}>
            Starter catalog
          </button>
        )}
        {edit && (
          <button className="btn" onClick={() => modal(<ImportItems />)}>
            Import items
          </button>
        )}
        <button
          className="btn"
          disabled={!d.products.length}
          onClick={() =>
            modal(<QRDownloads filtered={found} selected={picked} />)
          }
        >
          <Download size={16} /> Download QR codes
        </button>
        {edit && (
          <select
            aria-label="Export inventory"
            value=""
            style={{ width: "auto" }}
            onChange={async (e) => {
              const type = e.target.value;
              try {
                await (
                  await import("../inventoryFiles")
                ).exportItems(found, type);
              } catch (e: any) {
                notice(e.message);
              }
            }}
          >
            <option value="" disabled>
              Export items
            </option>
            <option value="csv">CSV</option>
            <option value="xlsx">Excel</option>
            <option value="json">JSON</option>
          </select>
        )}
        {edit && (
          <button
            className="btn primary"
            onClick={() => modal(<ProductForm />)}
          >
            <Plus size={15} />
            Add product
          </button>
        )}
      </Head>
      <section className="card">
        <div className="cardhead">
          <div className="tabs">
            <button
              className={tab === "All products" ? "on" : ""}
              onClick={() => T("All products")}
            >
              All products <em>{d.products.length}</em>
            </button>
            <button
              className={tab === "Low stock" ? "on" : ""}
              onClick={() => T("Low stock")}
            >
              Low stock{" "}
              <em>{d.products.filter((p) => p.stock <= p.reorder).length}</em>
            </button>
          </div>
          <SearchBox value={search} set={S} hint="Search inventory" />
        </div>
        {picked.length > 0 && (
          <div className="actions wrap inventory-picked">
            <strong>{picked.length} selected</strong>
            <button
              className="btn mini"
              onClick={() =>
                modal(<QRDownloads filtered={found} selected={picked} />)
              }
            >
              Download selected
            </button>
            <button className="textbtn" onClick={() => setSelected(new Set())}>
              Clear selection
            </button>
          </div>
        )}
        <div className="scrolltable">
          <table className="inventory-list">
            <thead>
              <tr>
                <th>
                  <input
                    type="checkbox"
                    aria-label="Select all results"
                    disabled={!found.length}
                    checked={checked}
                    ref={(el) => {
                      if (el)
                        el.indeterminate =
                          !checked && found.some((p) => selected.has(p.id));
                    }}
                    onChange={(e) => toggle(found, e.target.checked)}
                  />
                </th>
                <th>Product</th>
                <th>SKU / barcode</th>
                <th>Price</th>
                <th>Stock</th>
                <th>Batch / expiry</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {found.map((p) => (
                <tr key={p.id}>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={"Select " + p.name}
                      checked={selected.has(p.id)}
                      onChange={(e) => toggle([p], e.target.checked)}
                    />
                  </td>
                  <td>
                    <div className="idcell">
                      <Thumb p={p} />
                      <div>
                        <b>{p.name}</b>
                        <small>{p.category}</small>
                        <strong className="mobile-price">
                          {money(p.price)} / {p.unit}
                        </strong>
                        <button
                          className="textbtn mobile-code"
                          onClick={() => modal(<Codes p={p} />)}
                        >
                          QR / download
                        </button>
                      </div>
                    </div>
                  </td>
                  <td>
                    {p.sku}
                    <small>{p.barcode}</small>
                    <button
                      className="textbtn"
                      onClick={() => modal(<Codes p={p} />)}
                    >
                      QR / copy / download
                    </button>
                  </td>
                  <td>
                    <strong>
                      {money(p.price)} / {p.unit}
                    </strong>{" "}
                    {p.regular && p.regular > p.price ? (
                      <s>{money(p.regular)}</s>
                    ) : null}
                  </td>
                  <td>
                    <span
                      className={
                        "status " + (p.stock <= p.reorder ? "amber" : "green")
                      }
                    >
                      {p.stock} {p.unit}
                    </span>
                  </td>
                  <td>
                    {p.batch || "—"}
                    <small>{p.expiry?.slice(0, 10) || "No expiry"}</small>
                  </td>
                  <td>
                    <div className="actions">
                      <button
                        className="squarelink"
                        aria-label={"Print label for " + p.name}
                        onClick={() => modal(<BarcodeLabel p={p} />)}
                      >
                        <Barcode size={16} />
                      </button>
                      {edit && (
                        <>
                          <button
                            className="btn mini"
                            onClick={() => modal(<StockLots p={p} />)}
                          >
                            Batches
                          </button>
                          <button
                            className="btn mini"
                            onClick={() => modal(<ProductForm p={p} />)}
                          >
                            Edit
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!found.length && <Empty>No matching products.</Empty>}
      </section>
    </>
  );
}
export function Customers() {
  const { d, modal, act } = useWS(),
    [filter, F] = useState("");
  const rows = d.customers.filter((c) =>
    (c.name + c.phone + c.email).toLowerCase().includes(filter.toLowerCase()),
  );
  return (
    <>
      <Head
        title="Customers"
        sub="Manage customer records, loyalty balances and digital cards."
      >
        <button
          className="btn primary"
          onClick={() =>
            modal(
              <Form
                title="Add customer"
                fields={[
                  { name: "name", label: "Name" },
                  { name: "phone", label: "Phone number", type: "tel" },
                  {
                    name: "email",
                    label: "Email",
                    type: "email",
                    required: false,
                  },
                ]}
                submit={(v) => act("customer", v)}
              />,
            )
          }
        >
          <Plus size={15} />
          Add customer
        </button>
      </Head>
      <section className="card">
        <CardHead title="Customer directory" sub={rows.length + " customers"}>
          <SearchBox hint="Name, phone or email" value={filter} set={F} />
        </CardHead>
        <div className="scrolltable">
          <table>
            <thead>
              <tr>
                <th>Customer</th>
                <th>Phone</th>
                <th>Points</th>
                <th>Store credit</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id}>
                  <td>
                    <div className="idcell">
                      <i className="avatar tint">{initial(c.name)}</i>
                      <div>
                        <b>{c.name}</b>
                        <small>{c.email}</small>
                      </div>
                    </div>
                  </td>
                  <td>{c.phone}</td>
                  <td>{c.points}</td>
                  <td>{money(c.wallet)}</td>
                  <td>
                    <button
                      className="btn mini"
                      onClick={() => modal(<Loyalty c={c} />)}
                    >
                      Loyalty card
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
function Loyalty({ c }: { c: Customer }) {
  const [token, T] = useState(""),
    [error, E] = useState("");
  useEffect(() => {
    api("/tokens/loyalty/" + c.id)
      .then((r) => T(r.token))
      .catch((e) => E(e.message));
  }, [c.id]);
  return (
    <div className="text-center printarea">
      <h2>{c.name}</h2>
      <p>{c.points} loyalty points</p>
      {token && <QR value={token} size={200} />}
      <p>{c.phone}</p>
      {error && <p className="error">{error}</p>}
      <button className="btn noprint" onClick={() => print()}>
        Print loyalty card
      </button>
    </div>
  );
}
function NewOrder() {
  const { d, act, close, notice } = useWS(),
    [lines, L] = useState<Line[]>(
      d.products.length ? [{ product_id: d.products[0].id, qty: 1 }] : [],
    ),
    [error, E] = useState("");
  return (
    <>
      <h2>Create order</h2>
      <form
        className="form"
        onSubmit={async (e) => {
          e.preventDefault();
          const f = Object.fromEntries(new FormData(e.currentTarget));
          try {
            await act("newOrder", { ...f, items: lines });
            close();
            notice("Order and packing label created");
          } catch (e) {
            E((e as Error).message);
          }
        }}
      >
        <label>
          Customer
          <input name="customer" required />
        </label>
        <label>
          Shipping address
          <input name="address" required />
        </label>
        {lines.map((l, i) => (
          <div className="inlinefields" key={i}>
            <label>
              Item
              <select
                value={l.product_id}
                onChange={(e) =>
                  L(
                    lines.map((v, n) =>
                      n === i ? { ...v, product_id: e.target.value } : v,
                    ),
                  )
                }
              >
                {d.products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Units
              <input
                type="number"
                min={1}
                required
                value={l.qty}
                onChange={(e) =>
                  L(
                    lines.map((v, n) =>
                      n === i ? { ...v, qty: Number(e.target.value) } : v,
                    ),
                  )
                }
              />
            </label>
          </div>
        ))}
        <button
          type="button"
          className="btn"
          disabled={lines.length >= d.products.length}
          onClick={() =>
            L([
              ...lines,
              {
                product_id: d.products.find(
                  (p) => !lines.some((l) => l.product_id === p.id),
                )!.id,
                qty: 1,
              },
            ])
          }
        >
          Add line
        </button>
        {error && <p className="error">{error}</p>}
        <button className="btn primary" disabled={!lines.length}>
          Create order
        </button>
      </form>
    </>
  );
}
function Shipping({ o }: { o: OrderRow }) {
  const { d } = useWS(),
    [token, T] = useState(""),
    [error, E] = useState("");
  useEffect(() => {
    api("/tokens/order/" + o.id)
      .then((r) => T(r.token))
      .catch((e) => E(e.message));
  }, [o.id]);
  return (
    <>
      <h2>Shipping label & packing slip</h2>
      <div className="labelprint printarea">
        <h2>{d.tenant.name}</h2>
        <b>{o.reference}</b>
        <p>
          {o.customer}
          <br />
          {o.address}
        </p>
        <img
          alt={o.tracking}
          src={
            "/api/barcode?type=code128&value=" + encodeURIComponent(o.tracking)
          }
        />
        {o.items.map((l) => (
          <div className="listrow" key={l.product_id}>
            <span>{d.products.find((p) => p.id === l.product_id)?.name}</span>
            <b>× {l.qty}</b>
          </div>
        ))}
        {token && (
          <>
            <QR value={location.origin + "/track/" + token} size={90} />
            <small>Track this order</small>
          </>
        )}
      </div>
      {error && <p className="error">{error}</p>}
      <button className="btn primary" onClick={() => print()}>
        <Printer size={15} />
        Print documents
      </button>
    </>
  );
}
function PayLink({ o }: { o: OrderRow }) {
  const { d } = useWS(),
    [provider, P] = useState(d.integrations.Stripe ? "Stripe" : "Razorpay"),
    [url, U] = useState(""),
    [err, E] = useState(""),
    [busy, B] = useState(false);
  return (
    <>
      <h2>Order payment link</h2>
      <p>
        {o.reference} · {o.customer}
      </p>
      <div className="form mt">
        <label>
          Payment provider
          <select value={provider} onChange={(e) => P(e.target.value)}>
            {["Stripe", "Razorpay"].map((s) => (
              <option disabled={!d.integrations[s]} key={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        {url ? (
          <>
            <QR value={url} />
            <a href={url} target="_blank" rel="noreferrer" className="btn">
              Open checkout
            </a>
            <input
              aria-label="Checkout URL"
              value={url}
              readOnly
              onFocus={(e) => e.target.select()}
            />
          </>
        ) : (
          <button
            className="btn primary"
            disabled={busy || !d.integrations[provider]}
            onClick={async () => {
              B(true);
              try {
                U(
                  (await api("/payment-link", { provider, order_id: o.id }))
                    .url,
                );
              } catch (e) {
                E((e as Error).message);
              } finally {
                B(false);
              }
            }}
          >
            Generate payment link
          </button>
        )}
        {err && <p className="error">{err}</p>}
      </div>
    </>
  );
}
export function Orders() {
  const { d, modal, go } = useWS(),
    [search, S] = useState(""),
    [status, V] = useState("All orders");
  const rows = d.orders.filter(
    (o) =>
      (o.reference + o.customer + o.tracking)
        .toLowerCase()
        .includes(search.toLowerCase()) &&
      (status === "All orders" || o.status === status),
  );
  return (
    <>
      <Head
        title="Orders"
        sub="Track fulfillment from packing slip to dispatch."
      >
        <button
          className="btn"
          onClick={() => {
            sessionStorage.setItem("scan.mode", "Packing");
            go("Scanner");
          }}
        >
          <ScanLine size={15} />
          Packing scanner
        </button>
        {d.user.role !== "packer" && (
          <button className="btn primary" onClick={() => modal(<NewOrder />)}>
            <Plus size={15} />
            Create order
          </button>
        )}
      </Head>
      <section className="card">
        <div className="cardhead">
          <select
            aria-label="Order status"
            value={status}
            onChange={(e) => V(e.target.value)}
          >
            {[
              "All orders",
              "Awaiting packing",
              "Packing",
              "Ready for dispatch",
            ].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
          <SearchBox value={search} set={S} hint="Search orders" />
        </div>
        <div className="scrolltable">
          <table>
            <thead>
              <tr>
                <th>Order</th>
                <th>Customer</th>
                <th>Items packed</th>
                <th>Payment</th>
                <th>Status</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((o) => (
                <tr key={o.id}>
                  <td>
                    <b>#{o.reference}</b>
                    <small>{o.tracking}</small>
                  </td>
                  <td>{o.customer}</td>
                  <td>
                    {Object.values(o.packed).reduce((n, v) => n + v, 0)} /{" "}
                    {o.items.reduce((n, v) => n + v.qty, 0)}
                  </td>
                  <td>
                    {(o as any).payment_state === "paid" ? (
                      <span className="status green">Paid</span>
                    ) : d.user.role !== "packer" &&
                      (d.integrations.Stripe || d.integrations.Razorpay) ? (
                      <button
                        className="btn mini"
                        onClick={() => modal(<PayLink o={o} />)}
                      >
                        Payment link
                      </button>
                    ) : (
                      <span className="status neutral">Unpaid</span>
                    )}
                  </td>
                  <td>
                    <Status s={o.status} />
                  </td>
                  <td>
                    <button
                      className="btn mini"
                      onClick={() => modal(<Shipping o={o} />)}
                    >
                      <Printer size={14} />
                      Print label
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!rows.length && <Empty>No orders match.</Empty>}
      </section>
    </>
  );
}
function NewEvent({ copy }: { copy?: EventRow }) {
  const { act, close, notice, d } = useWS(),
    [questions, Questions] = useState<Question[]>(copy?.questions || []),
    [busy, Busy] = useState(false),
    [tiers, T] = useState(
      copy?.tiers.map((t) => ({ ...t, price: t.price / 100 })) || [
        { name: "General Admission", price: 15, capacity: 100, group: 1 },
      ],
    ),
    [err, E] = useState("");
  return (
    <>
      <h2>Create event</h2>
      <form
        className="form"
        onSubmit={async (e) => {
          e.preventDefault();
          const f = Object.fromEntries(new FormData(e.currentTarget));
          try {
            if (busy) return;
            Busy(true);
            await act("event", {
              ...f,
              publish: f.publish === "on",
              questions: questions.map((q) => ({
                ...q,
                options: q.options?.map((s) => s.trim()).filter(Boolean),
              })),
              starts_at: new Date(String(f.starts_at)).toISOString(),
              ends_at: new Date(String(f.ends_at)).toISOString(),
              tiers: tiers.map((t) => ({
                ...t,
                price: Math.round(t.price * 100),
              })),
            });
            close();
            notice(
              f.publish
                ? "Event published on the homepage"
                : "Private event created",
            );
          } catch (e) {
            E((e as Error).message);
          } finally {
            Busy(false);
          }
        }}
      >
        {[
          ["name", "Event name", "text"],
          ["venue", "Venue", "text"],
          ["starts_at", "Start", "datetime-local"],
          ["ends_at", "End", "datetime-local"],
        ].map(([k, l, t]) => (
          <label key={k}>
            {l}
            <input
              name={k}
              type={t}
              defaultValue={
                copy &&
                (k === "venue"
                  ? copy.venue
                  : k === "name"
                    ? copy.name + " (copy)"
                    : "")
              }
              required
            />
          </label>
        ))}
        {tiers.map((t, i) => (
          <fieldset key={i}>
            <legend>Pass tier {i + 1}</legend>
            {(["name", "price", "capacity", "group"] as const).map((k, n) => (
              <label key={k}>
                {
                  [
                    "Pass name",
                    "Price (" + (d.tenant.brand.currency || "INR") + ")",
                    "Capacity (people)",
                    "People per pass",
                  ][n]
                }
                <input
                  type={k === "name" ? "text" : "number"}
                  step={k === "price" ? ".01" : "1"}
                  min={k === "price" ? 0 : 1}
                  required
                  value={t[k]}
                  onChange={(e) =>
                    T(
                      tiers.map((v, j) =>
                        j === i
                          ? {
                              ...v,
                              [k]:
                                k === "name"
                                  ? e.target.value
                                  : Number(e.target.value),
                            }
                          : v,
                      ),
                    )
                  }
                />
              </label>
            ))}
            {tiers.length > 1 && (
              <button
                className="btn"
                type="button"
                onClick={() => T(tiers.filter((_, j) => j !== i))}
              >
                Remove tier
              </button>
            )}
          </fieldset>
        ))}
        <button
          type="button"
          className="btn"
          onClick={() =>
            T([...tiers, { name: "VIP", price: 35, capacity: 50, group: 1 }])
          }
        >
          Add pass tier
        </button>
        <QuestionEditor fields={questions} onChange={Questions} />
        <label className="check">
          <input type="checkbox" name="publish" />
          Publish on the homepage and open public bookings
        </label>
        <small>
          Leave unchecked to keep the event private. You can change the poster
          and description in Booking office.
        </small>
        {err && <p className="error">{err}</p>}
        <button className="btn primary" disabled={busy}>
          Create event
        </button>
      </form>
    </>
  );
}
function Issue({ ev }: { ev: EventRow }) {
  const { d, act } = useWS(),
    [holder, Holder] = useState(""),
    [answers, Answers] = useState<string[]>([]),
    [issuedId, Id] = useState(""),
    [number, NumberLabel] = useState(""),
    [tier, T] = useState(ev.tiers[0].name),
    [mode, Mode] = useState("waiting"),
    [queued, Queued] = useState(false),
    [delivery, D] = useState("Download"),
    [payment, Pay] = useState("Complimentary"),
    [to, V] = useState(""),
    [token, K] = useState(""),
    [busy, B] = useState(false),
    [err, E] = useState("");
  const pdf = ["WhatsApp", "Email"].includes(delivery);
  const direct = pdf && mode === "direct";
  if (token)
    return (
      <div className="text-center printarea classic-pass">
        <Ticket size={26} />
        <h2>{ev.name}</h2>
        <p>
          {tier} · {ev.venue}
        </p>
        <p>
          {passDate(ev.starts_at).day} · Admit{" "}
          {ev.tiers.find((t) => t.name === tier)?.group}
        </p>
        <small>{passDate(ev.starts_at).time}</small>
        <p>{holder}</p>
        <strong>{number}</strong>
        <QR value={number} size={280} pass />
        <p>
          {delivery === "Download"
            ? "Present at entry."
            : delivery === "SMS"
              ? "SMS queued."
              : queued
                ? "PDF queued. Check Delivery in View tickets."
                : mode === "draft"
                  ? "Saved to drafts."
                  : "On the waiting list. Confirm sending in View tickets."}
        </p>
        <button
          className="btn noprint"
          onClick={async () => {
            const r = await fetch("/api/dispatch/" + ev.id, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ action: "file", ids: [issuedId] }),
            });
            if (r.ok) {
              const url = URL.createObjectURL(await r.blob());
              const a = document.createElement("a");
              a.href = url;
              a.download = "Ticket-" + number + ".pdf";
              a.click();
              setTimeout(() => URL.revokeObjectURL(url), 30000);
            } else E((await r.json()).error);
          }}
        >
          Download ticket PDF
        </button>
        {err && <p className="error">{err}</p>}
        <button className="btn noprint" onClick={() => print()}>
          Print / save pass
        </button>
        <button
          className="btn noprint"
          disabled={busy}
          onClick={() => {
            K("");
            Queued(false);
            Mode("waiting");
            Holder("");
            Answers([]);
            V("");
            E("");
            Pay("Complimentary");
          }}
        >
          Issue another
        </button>
      </div>
    );
  return (
    <>
      <h2>Issue ticket</h2>
      <p>{ev.name}</p>
      <form
        className="form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          B(true);
          try {
            E("");
            const address = pdf ? recipient(delivery, to) : to;
            if (
              direct &&
              !confirmPdf(ev.name + " ticket for " + holder, delivery, address)
            )
              return;
            const r = await act("issue", {
              event_id: ev.id,
              holder,
              answers,
              tier,
              delivery,
              draft: mode === "draft",
              direct,
              confirmed: direct,
              to: address,
              payment,
            });
            NumberLabel(r.number);
            Id(r.id);
            K(r.token);
            if (direct) {
              if (!r.queued) {
                try {
                  await sendWaiting(
                    "/dispatch/" + ev.id,
                    r.id,
                    delivery,
                    address,
                  );
                } catch {
                  E(
                    "Ticket issued. Delivery unconfirmed. Check View tickets before retrying.",
                  );
                  return;
                }
              }
              Queued(true);
            }
          } catch (e) {
            E((e as Error).message);
          } finally {
            B(false);
          }
        }}
      >
        <label>
          Pass tier
          <select value={tier} onChange={(e) => T(e.target.value)}>
            {ev.tiers.map((t) => (
              <option key={t.name} value={t.name}>
                {t.name} · {money(t.price)} · Admit {t.group}
              </option>
            ))}
          </select>
        </label>
        <label>
          Ticket holder
          <input
            required
            maxLength={100}
            value={holder}
            onChange={(e) => Holder(e.target.value)}
          />
        </label>
        <TicketFields
          fields={ev.questions}
          values={answers}
          onChange={Answers}
        />
        <label>
          Payment received
          <select value={payment} onChange={(e) => Pay(e.target.value)}>
            {["Complimentary", "Cash", "Card", "UPI", "Wallet"].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
        <label>
          Delivery
          <select
            value={delivery}
            onChange={(e) => {
              D(e.target.value);
              V("");
              Mode("waiting");
            }}
          >
            {["Download", "Email", "SMS", "WhatsApp"].map((s) => (
              <option
                value={s}
                disabled={s === "SMS" && !d.integrations[s]}
                key={s}
              >
                {s === "WhatsApp" ? "WhatsApp Business" : s}
              </option>
            ))}
          </select>
        </label>
        {pdf && (
          <>
            <label>
              PDF delivery
              <select value={mode} onChange={(e) => Mode(e.target.value)}>
                <option value="waiting">Waiting list</option>
                <option value="draft">Save to drafts</option>
                <option value="direct" disabled={!d.integrations[delivery]}>
                  Send directly
                </option>
              </select>
            </label>
            <small>
              {!d.integrations[delivery]
                ? "Connect a sender in Settings → PDF delivery to send directly."
                : direct
                  ? "Review the recipient before issuing. The connected provider will send the PDF."
                  : "Review and send from View tickets."}
            </small>
          </>
        )}
        {delivery !== "Download" && (
          <label>
            Recipient
            <input
              required
              type={delivery === "Email" ? "email" : "tel"}
              value={to}
              onChange={(e) => V(e.target.value)}
            />
          </label>
        )}
        {err && <p className="error">{err}</p>}
        <button className="btn primary" disabled={busy}>
          {busy ? "Issuing…" : direct ? "Issue and send PDF" : "Issue ticket"}
        </button>
      </form>
    </>
  );
}
function EventStatus({ ev }: { ev: EventRow }) {
  const { act, close, notice } = useWS();
  const [busy, Busy] = useState(false),
    [error, E] = useState("");
  const label = ev.deleted_at ? "Restore event" : "Delete event";
  return (
    <div className="form">
      <h2>{label}?</h2>
      <strong>{ev.name}</strong>
      <p>
        {ev.deleted_at
          ? "The event will return to your list. Publish it separately to reopen online bookings."
          : "This removes the event from public listings and stops new sales. Issued tickets remain valid and past sales are preserved. You can restore it from Deleted events."}
      </p>
      {error && <p className="error">{error}</p>}
      <div className="actions">
        <button className="btn" disabled={busy} onClick={close}>
          Cancel
        </button>
        <button
          className="btn primary"
          disabled={busy}
          onClick={async () => {
            Busy(true);
            try {
              await act(ev.deleted_at ? "restoreEvent" : "deleteEvent", {
                event_id: ev.id,
              });
              close();
              notice(
                ev.deleted_at
                  ? "Event restored"
                  : "Event moved to Deleted events",
              );
            } catch (e) {
              E((e as Error).message);
              Busy(false);
            }
          }}
        >
          {label}
        </button>
      </div>
    </div>
  );
}
export function Events() {
  const { d, go, modal } = useWS();
  const [deleted, Deleted] = useState(false),
    [search, Search] = useState("");
  const visible = d.events.filter(
    (ev) =>
      !!ev.deleted_at === deleted &&
      (ev.name + " " + ev.venue)
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  );
  return (
    <>
      <Head
        title="Events"
        sub="Choose whether to publish when creating an event. Manage public listings in the booking office."
      >
        <button className="btn" onClick={() => go("Booking office")}>
          <Ticket size={15} />
          Booking office
        </button>
        <button
          className="btn"
          onClick={() => {
            sessionStorage.setItem("scan.mode", "Event entry");
            go("Scanner");
          }}
        >
          <ScanLine size={15} />
          Gate scanner
        </button>
        <button
          className="btn primary"
          onClick={() => {
            Deleted(false);
            Search("");
            modal(<NewEvent />);
          }}
        >
          <Plus size={15} />
          Create event
        </button>
      </Head>
      <div className="actions wrap mb">
        <input
          aria-label="Find an event"
          placeholder="Search events or venues"
          value={search}
          onChange={(e) => Search(e.target.value)}
        />
        <button
          className="btn"
          onClick={() => {
            Deleted(!deleted);
            Search("");
          }}
        >
          {deleted ? "Active events" : "Deleted events"}
        </button>
      </div>
      <div className="twocol">
        {visible.map((ev) => (
          <section className="card pad" key={ev.id}>
            <span className="metricicon purple">
              <Ticket size={17} />
            </span>
            <h2 className="mt">{ev.name}</h2>
            <p className="muted">
              {ev.venue} · {dateLabel(ev.starts_at)} – {dateLabel(ev.ends_at)}
            </p>
            {!deleted && (
              <p className="muted mt">
                {Date.parse(ev.ends_at) <= Date.now()
                  ? "Ended · Hidden from homepage"
                  : ev.published
                    ? "Published on homepage"
                    : "Private · Hidden from homepage"}
              </p>
            )}
            <div className="eventstats">
              <div>
                <strong>{ev.issued}</strong>
                <small>Seats issued</small>
              </div>
              <div>
                <strong>{ev.admitted}</strong>
                <small>People admitted</small>
              </div>
            </div>
            {ev.tiers.map((t) => (
              <div className="listrow" key={t.name}>
                <b>{t.name}</b>
                <span>
                  {t.capacity} seats · {money(t.price)}
                </span>
              </div>
            ))}
            <p className="muted mt">
              {ev.questions?.length || 0} custom questions
            </p>
            <div className="actions wrap mt">
              {!deleted && (
                <button
                  className="btn primary"
                  disabled={Date.parse(ev.ends_at) <= Date.now()}
                  onClick={() => modal(<Issue ev={ev} />)}
                >
                  <Ticket size={15} />
                  {Date.parse(ev.ends_at) <= Date.now()
                    ? "Event ended"
                    : "Issue ticket"}
                </button>
              )}
              <button
                className="btn"
                onClick={() => {
                  sessionStorage.setItem("scan.event", ev.id);
                  sessionStorage.setItem("scan.mode", "Event entry");
                  go("Scanner");
                }}
              >
                Scan tickets
              </button>
              <button
                className="btn"
                onClick={() => modal(<GuestList event={ev} />)}
              >
                View tickets
              </button>
              <button
                className="btn"
                onClick={() => {
                  Deleted(false);
                  Search("");
                  modal(<NewEvent copy={ev} />);
                }}
              >
                Duplicate
              </button>
              <button
                className="btn"
                onClick={() => modal(<EventStatus ev={ev} />)}
              >
                {deleted ? "Restore event" : "Delete event"}
              </button>
            </div>
          </section>
        ))}
      </div>
      {!visible.length && (
        <Empty>
          {deleted
            ? "No deleted events found."
            : search
              ? "No matching events."
              : "Create your first event to issue passes."}
        </Empty>
      )}
      <section className="card mt">
        <CardHead
          title="Gate activity"
          sub="Entries per gate in the last 15 minutes"
        />
        {Array.from(new Set(d.attendance.map((a) => a.gate))).map((g) => (
          <div className="listrow" key={g}>
            <b>{g}</b>
            <span>
              {d.attendance
                .filter(
                  (a) =>
                    a.gate === g && +new Date(a.time) > Date.now() - 900000,
                )
                .reduce((n, a) => n + a.admit, 0)}{" "}
              entries / 15 min
            </span>
          </div>
        ))}
        {!d.attendance.length && (
          <Empty>Gate activity appears after the first check-in.</Empty>
        )}
      </section>
    </>
  );
}
