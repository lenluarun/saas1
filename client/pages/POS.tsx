import { validGstin } from "../../shared/gst";
import { usePairing } from "./Pairing";
import { mobile, invoiceSummary, upiUri } from "../../shared/model";
import { useEffect, useRef, useState } from "react";
import {
  Banknote,
  Barcode,
  Check,
  ChevronRight,
  CirclePause,
  Minus,
  Plus,
  ScanLine,
  Search,
  ShoppingBasket,
  ReceiptText,
  Trash2,
  Weight,
} from "lucide-react";
import {
  calculate,
  money,
  type Line,
  type Product,
  type Pay,
  type Sale,
} from "../../shared/model";
import { api } from "../offline";
import { Empty, Head, Thumb, useWS } from "../ui";
import { CameraItem, identifyItem } from "./RegisterTools";
import { ProductForm } from "./Operations";
import { Paper, QR, ReceiptView } from "./Receipts";
function FindReceipt() {
  const { modal } = useWS(),
    [code, C] = useState(""),
    [error, E] = useState("");
  return (
    <>
      <h2>Find receipt</h2>
      <form
        className="form"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            const s = await api("/register/receipt", { code });
            modal(<ReceiptView sale={s} />);
          } catch (e) {
            E((e as Error).message);
          }
        }}
      >
        <label>
          Invoice number or receipt QR
          <input
            autoFocus
            required
            value={code}
            onChange={(e) => C(e.target.value)}
          />
        </label>
        {error && <p className="error">{error}</p>}
        <button className="btn primary">Find receipt</button>
      </form>
    </>
  );
}
function EditRegisterItem() {
  const { d, modal } = useWS(),
    [term, setTerm] = useState("");
  const items = d.products.filter((p) =>
    [p.name, p.sku, p.barcode].some((v) =>
      v.toLowerCase().includes(term.toLowerCase()),
    ),
  );
  return (
    <>
      <h2>Edit inventory item</h2>
      <label className="form">
        Find an item
        <input
          autoFocus
          value={term}
          onChange={(e) => setTerm(e.target.value)}
        />
      </label>
      <div className="findrows">
        {items.map((p) => (
          <button key={p.id} onClick={() => modal(<ProductForm p={p} />)}>
            {p.name}
            <small>
              {p.sku} · {p.stock} {p.unit} available
            </small>
          </button>
        ))}
        {!items.length && <p>No matching items.</p>}
      </div>
    </>
  );
}
export function POS() {
  const { d, act, modal, notice } = useWS();
  const scanItem = () =>
    modal(
      <CameraItem
        add={add}
        onUnknown={
          ["owner", "manager"].includes(d.user.role)
            ? (code) => modal(<ProductForm code={code} />)
            : undefined
        }
      />,
    );
  const key = "cart/" + d.tenant.id + "/" + d.user.id;
  const [cart, L] = useState<Line[]>(() => {
    try {
      return JSON.parse(sessionStorage.getItem(key) || "[]").filter((l: Line) =>
        d.products.some((p) => p.id === l.product_id),
      );
    } catch {
      return [];
    }
  });
  const pairing = usePairing(L);
  const lines = cart.filter((l) =>
    d.products.some(
      (p) =>
        p.id === l.product_id && (p.unit === "kg" || Number.isInteger(l.qty)),
    ),
  );
  const [phone, setPhone] = useState(""),
    [name, setName] = useState(""),
    [email, setEmail] = useState("");
  const [term, S] = useState(""),
    [category, K] = useState("All items"),
    [customer, C] = useState(""),
    [coupon, U] = useState(""),
    [code, Q] = useState(""),
    [held, H] = useState(false);
  const [exchange, setExchange] = useState("");
  const notes =
    d.itemReturns && ["owner", "cashier"].includes(d.user.role)
      ? d.sales
          .filter((s) => (s.customer_id || "") === customer)
          .flatMap((s) =>
            (s.credits || [])
              .filter((n) => !n.replacement)
              .map((n) => ({
                id: s.id,
                reference: n.reference,
                total: n.total,
              })),
          )
      : [];
  const credit = notes.find((n) => n.reference === exchange);
  const selected = d.customers.find((c) => c.id === customer);
  const choose = (id: string) => {
    setExchange("");
    C(id);
    setPhone(d.customers.find((c) => c.id === id)?.phone || "");
    setName("");
    setEmail("");
  };
  const reset = () => {
    L([]);
    U("");
    Q("");
    choose("");
    M("");
  };
  const search = useRef<HTMLInputElement>(null);
  const [message, M] = useState("");
  useEffect(() => {
    sessionStorage.setItem(key, JSON.stringify(lines));
  }, [cart, key, d.products]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "F2") {
        e.preventDefault();
        search.current?.focus();
      }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);
  const amount = lines.length
    ? calculate(
        d.products,
        lines,
        coupon === d.tenant.brand.couponCode ? coupon : "",
        d.tenant.brand.couponCode
          ? { [d.tenant.brand.couponCode]: d.tenant.brand.couponPercent }
          : {},
      )
    : null;
  function qty(p: Product, v: number) {
    if (!Number.isFinite(v) || Math.round(v * 1000) / 1000 !== v || v > 100000)
      return;
    if (v > p.stock) {
      notice("Only " + p.stock + " available");
      return;
    }
    if (v <= 0) L((ls) => ls.filter((l) => l.product_id !== p.id));
    else
      L((ls) =>
        ls.find((l) => l.product_id === p.id)
          ? ls.map((l) => (l.product_id === p.id ? { ...l, qty: v } : l))
          : [...ls, { product_id: p.id, qty: v }],
      );
  }
  function add(p: Product) {
    if ((lines.find((l) => l.product_id === p.id)?.qty || 0) + 1 > p.stock)
      return notice("Only " + p.stock + " available");
    L((old) => {
      const prior = old.find((l) => l.product_id === p.id);
      if (!prior) return [...old, { product_id: p.id, qty: 1 }];
      if (prior.qty + 1 > p.stock) return old;
      return old.map((l) =>
        l.product_id === p.id ? { ...l, qty: l.qty + 1 } : l,
      );
    });
    S("");
  }
  const found = d.products.filter(
    (p) =>
      (category === "All items" || p.category === category) &&
      (p.name + p.barcode + p.sku).toLowerCase().includes(term.toLowerCase()),
  );
  const checkout = async () => {
    if (!amount) return;
    if (exchange && !credit) return notice("Review the exchange credit note");
    if (phone && !/^\+?[0-9 ()-]{7,22}$/.test(phone))
      return notice("Check the mobile number");
    if (phone && !/^[1-9]\d{6,14}$/.test(mobile(phone)))
      return notice("Check the mobile number");
    if (
      lines.some(
        (l) => d.products.find((p) => p.id === l.product_id)!.stock < l.qty,
      )
    )
      return notice("Check available stock before checkout");
    if (pairing.paired && !(await pairing.disconnect())) return;
    modal(
      <Checkout
        draft={{
          ...amount,
          id: "Pending",
          reference: "Preview",
          replacementFor: credit?.reference,
          status: "Preview",
          payments: [],
          channel: "Retail POS",
          customer: selected?.name || name.trim() || "Walk-in customer",
          customer_id: customer || null,
          cashier: d.user.name,
          created_at: new Date().toISOString(),
          coupon,
          details: { mobile: phone || selected?.phone || "" },
          points: phone || customer ? Math.floor(amount.total / 100) : 0,
        }}
        confirm={async (payments, details, paper) => {
          const res = await act("sale", {
            exchange: credit
              ? { id: credit.id, reference: credit.reference }
              : undefined,
            items: lines,
            ...details,
            coupon,
            customer_id: customer || null,
            phone: phone || undefined,
            name: !selected ? name.trim() || undefined : undefined,
            email: !selected ? email.trim() || undefined : undefined,
            payments,
          });
          const sale = {
            id: res.id,
            reference: res.reference,
            replacementFor: credit?.reference,
            details: res.details,
            cashier: d.user.name,
            channel: "Retail POS",
            customer:
              res.customer || selected?.name || name || "Walk-in customer",
            customer_id: res.customer_id || customer || null,
            points: phone || customer ? Math.floor(amount.total / 100) : 0,
            coupon,
            created_at: new Date().toISOString(),
            ...amount,
            payments,
            status: "Completed",
          } as Sale;
          reset();
          if (!res.offline)
            modal(
              <ReceiptView
                sale={sale}
                initialWidth={paper}
                token={res.token}
                phone={phone}
                contactEmail={selected?.email || email}
              />,
            );
          else
            modal(
              <>
                <h2>
                  {res.uncertain
                    ? "Payment queued for confirmation"
                    : "Cash sale saved offline"}
                </h2>
                <p>
                  {res.reference} · {money(amount.total)}
                </p>
                <p>
                  Keep this reference. The register will reconcile it when
                  connected.
                </p>
              </>,
            );
        }}
      />,
    );
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"]')) return;
      if (e.key === "F8") {
        e.preventDefault();
        checkout();
      }
      if (e.key === "F4") {
        e.preventDefault();
        scanItem();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  return (
    <>
      <Head title="Point of sale" sub="F2 search · F4 scan · F8 checkout">
        {pairing.button}
        <button className="btn" onClick={scanItem}>
          Camera / code
        </button>
        {["owner", "manager"].includes(d.user.role) && (
          <button className="btn" onClick={() => modal(<ProductForm />)}>
            Add item
          </button>
        )}
        {["owner", "manager"].includes(d.user.role) &&
          d.products.length > 0 && (
            <button className="btn" onClick={() => modal(<EditRegisterItem />)}>
              Edit inventory
            </button>
          )}
        {d.user.role !== "floor" && (
          <button className="btn" onClick={() => modal(<FindReceipt />)}>
            <ReceiptText size={15} />
            Find receipt
          </button>
        )}
        <button className="btn" onClick={() => H(!held)}>
          <CirclePause size={15} />
          Held carts ({d.holds.length})
        </button>
      </Head>
      {pairing.panel}
      {held && (
        <section className="card pad">
          <h2>Held carts</h2>
          {d.holds.length ? (
            d.holds.map((h) => (
              <div className="listrow" key={h.id}>
                <span>{h.name}</span>
                <button
                  className="btn"
                  disabled={lines.length > 0}
                  onClick={async () => {
                    try {
                      const r = await act("resume", { id: h.id });
                      L(r.items);
                      H(false);
                    } catch (e) {
                      notice((e as Error).message);
                    }
                  }}
                >
                  Resume
                </button>
              </div>
            ))
          ) : (
            <p className="muted">No held carts.</p>
          )}
          {lines.length > 0 && (
            <small>
              Hold or complete your current cart before resuming another.
            </small>
          )}
        </section>
      )}
      <div className="posgrid">
        <section>
          <form
            className="searchfield large"
            onSubmit={async (e) => {
              e.preventDefault();
              const { match: p } = identifyItem(d.products, term);
              if (p) add(p);
              else if (term.startsWith("tm1.")) {
                try {
                  const r = await api("/loyalty", { token: term });
                  choose(r.id);
                  S("");
                  notice("Loyalty account selected");
                } catch (e) {
                  notice((e as Error).message);
                }
              } else if (found.length === 1) add(found[0]);
              else notice("Choose a matching product");
            }}
          >
            <ScanLine size={18} />
            <input
              ref={search}
              autoFocus
              value={term}
              onChange={(e) => S(e.target.value)}
              placeholder="Scan barcode or search products"
            />
            <kbd>F2</kbd>
          </form>
          <div className="tabs wrap">
            {["All items", ...new Set(d.products.map((p) => p.category))].map(
              (c) => (
                <button
                  key={c}
                  className={category === c ? "on" : ""}
                  onClick={() => K(c)}
                >
                  {c}
                </button>
              ),
            )}
          </div>
          <div className="productgrid">
            {found.map((p) => (
              <button
                key={p.id}
                className="producttile"
                disabled={p.stock <= 0}
                onClick={() => add(p)}
              >
                <Thumb p={p} />
                <div>
                  <small>
                    {p.category} · {p.stock} {p.unit} available
                  </small>
                  <b>{p.name}</b>
                  <span>
                    {p.regular && p.regular > p.price ? (
                      <s>{money(p.regular)}</s>
                    ) : null}
                    {money(p.price)}
                    {p.unit === "kg" ? "/kg" : ""}
                    <Plus size={15} />
                  </span>
                </div>
              </button>
            ))}
          </div>
        </section>
        {lines.length > 0 && (
          <button
            className="btn primary cartjump"
            onClick={() =>
              document
                .getElementById("sale-cart")
                ?.scrollIntoView({ behavior: "smooth" })
            }
          >
            View cart · {money(amount!.total)}
          </button>
        )}
        <section id="sale-cart" className="card cart">
          <div className="cardhead">
            <h2>Current sale</h2>
            <span className="count">{lines.length} items</span>
          </div>
          <div className="form pad memberbox">
            <label>
              Customer mobile
              <input
                type="tel"
                maxLength={22}
                placeholder="Enter number for loyalty & receipt"
                value={phone}
                onChange={(e) => {
                  const value = e.target.value;
                  setPhone(value);
                  setExchange("");
                  C(
                    value
                      ? d.customers.find(
                          (c) => mobile(c.phone) === mobile(value),
                        )?.id || ""
                      : "",
                  );
                  setName("");
                  setEmail("");
                }}
              />
            </label>
            {selected ? (
              <small>
                {selected.name} · {selected.points} points ·{" "}
                {money(selected.wallet)} credit
              </small>
            ) : (
              phone && (
                <>
                  <input
                    aria-label="Customer name"
                    placeholder="Customer name (optional)"
                    maxLength={80}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                  <input
                    type="email"
                    aria-label="Customer email"
                    placeholder="Email (optional)"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </>
              )
            )}
            {(phone || customer) && (
              <small>
                +{Math.floor((amount?.total || 0) / 100)} points on this sale ·{" "}
                <button className="textbtn" onClick={() => choose("")}>
                  Clear customer
                </button>
              </small>
            )}
            <select
              className="fullwidth"
              aria-label="Customer"
              value={customer}
              onChange={(e) => choose(e.target.value)}
            >
              <option value="">
                {phone ? "New loyalty customer" : "Walk-in customer"}
              </option>
              {d.customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} · {c.phone}
                </option>
              ))}
            </select>
          </div>
          {!lines.length && (
            <Empty>
              <ShoppingBasket size={31} />
              <b>Your cart is empty</b>
              <span>Scan or select a product.</span>
            </Empty>
          )}
          {lines.map((l, index) => {
            const p = d.products.find((p) => p.id === l.product_id)!;
            return (
              <div key={p.id} className="cartitem">
                <div>
                  <b>{p.name}</b>
                  <small>
                    {money(p.price)} / {p.unit} · {p.stock} available
                  </small>
                  {!!amount?.items[index].discount && (
                    <small>
                      Discount {money(amount.items[index].discount)}
                    </small>
                  )}
                  {["owner", "manager"].includes(d.user.role) && (
                    <button
                      className="textbtn"
                      onClick={() => modal(<ProductForm p={p} />)}
                    >
                      Edit item
                    </button>
                  )}
                </div>
                <div className="stepper">
                  <button
                    aria-label={"Remove one " + p.name}
                    onClick={() => qty(p, l.qty - 1)}
                  >
                    <Minus size={13} />
                  </button>
                  {p.unit === "kg" ? (
                    <input
                      aria-label="Weight in kilograms"
                      type="number"
                      min=".001"
                      step=".001"
                      value={l.qty}
                      onChange={(e) => qty(p, Number(e.target.value))}
                    />
                  ) : (
                    <span>{l.qty}</span>
                  )}
                  <button
                    aria-label={"Add one " + p.name}
                    onClick={() => qty(p, l.qty + 1)}
                  >
                    <Plus size={13} />
                  </button>
                </div>
                <b>{money(amount!.items[index].total)}</b>
                <button
                  className="icon"
                  aria-label={"Remove " + p.name}
                  onClick={() => qty(p, 0)}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            );
          })}
          {lines.some(
            (l) => d.products.find((p) => p.id === l.product_id)?.unit === "kg",
          ) && (
            <button
              className="textbtn pad"
              onClick={async () => {
                let port: any, reader: any;
                try {
                  const serial = (navigator as any).serial;
                  if (!serial)
                    throw Error(
                      "Web Serial is unavailable. Enter scale weight in kg.",
                    );
                  port = await serial.requestPort();
                  await port.open({ baudRate: 9600 });
                  reader = port.readable.getReader();
                  let raw = "";
                  const timeout = setTimeout(() => reader.cancel(), 10000);
                  try {
                    while (raw.length < 256 && !/[\r\n]/.test(raw)) {
                      const v = await reader.read();
                      if (v.done) break;
                      raw += new TextDecoder().decode(v.value);
                    }
                  } finally {
                    clearTimeout(timeout);
                  }
                  const m = raw.match(/(\d+(?:\.\d+)?)\s*(kg|g)\b/i);
                  if (!m) throw Error("Expected a scale reading in kg or g");
                  const weight =
                    Number(m[1]) / (m[2].toLowerCase() === "g" ? 1000 : 1);
                  qty(
                    d.products.find(
                      (p) =>
                        p.id ===
                        lines.find(
                          (l) =>
                            d.products.find((p) => p.id === l.product_id)
                              ?.unit === "kg",
                        )!.product_id,
                    )!,
                    weight,
                  );
                } catch (e) {
                  notice((e as Error).message);
                } finally {
                  reader?.releaseLock();
                  await port?.close().catch(() => {});
                }
              }}
            >
              <Weight size={15} />
              Read scale
            </button>
          )}
          <div className="cartfoot">
            {!!notes.length && (
              <label>
                Exchange credit note
                <select
                  value={exchange}
                  onChange={(e) => setExchange(e.target.value)}
                >
                  <option value="">New sale without exchange</option>
                  {notes.map((n) => (
                    <option key={n.reference} value={n.reference}>
                      {n.reference} · {money(n.total)}
                    </option>
                  ))}
                </select>
                {credit && (
                  <small>
                    The return was recorded separately. Collect the full amount
                    of this new sale.
                  </small>
                )}
              </label>
            )}
            {d.tenant.brand.couponCode && (
              <form
                className="coupon"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (
                    !code ||
                    code.toUpperCase() === d.tenant.brand.couponCode
                  ) {
                    U(code.toUpperCase());
                    M("");
                  } else M("Unknown coupon code");
                }}
              >
                <input
                  placeholder="Coupon code"
                  value={code}
                  onChange={(e) => Q(e.target.value)}
                />
                <button className="btn">Apply</button>
              </form>
            )}
            {coupon && (
              <small>
                Coupon {coupon} applied ·{" "}
                <button
                  className="textbtn"
                  onClick={() => {
                    U("");
                    Q("");
                  }}
                >
                  Remove
                </button>
              </small>
            )}
            {message && <small className="error">{message}</small>}
            {(amount
              ? invoiceSummary(
                  { ...amount, coupon },
                  d.tenant.brand.taxSystem || "Tax",
                )
              : [["Total", 0]]
            ).map(([s, v]) => (
              <div
                className={"receiptline " + (s === "Total" ? "total" : "")}
                key={s}
              >
                <span>{s}</span>
                <b>{money(Number(v) || 0)}</b>
              </div>
            ))}
            <button
              className="btn primary fullwidth"
              disabled={!lines.length}
              onClick={checkout}
            >
              <Banknote size={16} />
              Checkout <ChevronRight size={15} />
            </button>
            <button
              className="btn fullwidth"
              disabled={!lines.length}
              onClick={async () => {
                try {
                  if (pairing.paired && !(await pairing.disconnect())) return;
                  await act("hold", {
                    name: "Cart · " + new Date().toLocaleTimeString(),
                    items: lines,
                  });
                  reset();
                  notice("Cart held");
                } catch (e) {
                  notice((e as Error).message);
                }
              }}
            >
              Hold cart
            </button>
          </div>
        </section>
      </div>
    </>
  );
}
function Checkout({
  draft,
  confirm,
}: {
  draft: Sale;
  confirm: (
    p: Pay[],
    details: { qr: boolean; address: string; gstin: string },
    paper: string,
  ) => Promise<void>;
}) {
  const { d } = useWS();
  const total = draft.total;
  const [preview, showPreview] = useState(false),
    [paper, setPaper] = useState("80mm");
  const methods: Pay["method"][] = [
    "Cash",
    "Card",
    "UPI",
    "Wallet",
    "Store credit",
  ];
  const [qr, setQr] = useState(true),
    [address, setAddress] = useState(""),
    [gstin, setGstin] = useState(""),
    [ref, setRef] = useState(""),
    [ref2, setRef2] = useState("");
  const [a, A] = useState<Pay["method"]>("Cash"),
    [b, B] = useState<Pay["method"]>("Card"),
    [split, S] = useState(false),
    [cash, setCash] = useState(""),
    [first, F] = useState(""),
    [busy, Y] = useState(false),
    [err, E] = useState("");
  const cents = Math.round(Number(first) * 100);
  const validSplit =
    !split ||
    (Number.isSafeInteger(cents) && cents > 0 && cents < total && a !== b);
  const payments: Pay[] = split
    ? validSplit
      ? [
          { method: a, amount: cents, ref },
          { method: b, amount: total - cents, ref: ref2 },
        ]
      : []
    : [{ method: a, amount: total, ref }];
  const upi =
    a === "UPI"
      ? split
        ? Math.round(Number(first) * 100)
        : total
      : split && b === "UPI"
        ? total - Math.round(Number(first) * 100)
        : 0;
  return (
    <>
      <h2>{preview ? "Bill preview" : "Take payment"}</h2>
      <div className="receiptbar wrap">
        {preview ? (
          <>
            <button
              type="button"
              className="btn primary"
              onClick={() => showPreview(false)}
            >
              Back to payment
            </button>
            <select
              value={paper}
              aria-label="Preview paper size"
              onChange={(e) => setPaper(e.target.value)}
            >
              {["58mm", "80mm", "A4"].map((w) => (
                <option key={w}>{w}</option>
              ))}
            </select>
          </>
        ) : (
          <>
            <p className="checkouttotal">{money(total)}</p>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => showPreview(true)}
            >
              <ReceiptText size={16} />
              Preview bill
            </button>
          </>
        )}
      </div>
      {preview && (
        <section className="bill-draft">
          <p role="status">
            Unpaid preview · Invoice number{qr ? " and receipt QR" : ""} issued
            after checkout.
          </p>
          {!validSplit && (
            <p className="error">
              Complete the split to preview payment amounts.
            </p>
          )}
          <Paper
            sale={{
              ...draft,
              payments,
              details: { ...draft.details, qr, address, gstin },
            }}
            tenant={d.tenant}
            blocks={d.template}
            width={paper}
          />
          <button
            type="button"
            className="btn primary mt"
            onClick={() => showPreview(false)}
          >
            Continue to payment
          </button>
        </section>
      )}
      <form
        style={preview ? { display: "none" } : undefined}
        className="form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy || preview) return;
          Y(true);
          E("");
          try {
            if (!validSplit)
              throw Error("Choose different methods and a valid split amount");
            if (gstin.trim() && !validGstin(gstin))
              throw Error("Check the customer GSTIN format and check digit.");
            await confirm(
              payments,
              { qr, address, gstin: gstin.trim() },
              paper,
            );
          } catch (e) {
            E((e as Error).message);
          } finally {
            Y(false);
          }
        }}
      >
        <label>
          Payment method
          <select value={a} onChange={(e) => A(e.target.value as any)}>
            {methods.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        {!split && a === "Cash" && (
          <label>
            Cash received (optional)
            <input
              type="number"
              step=".01"
              min={total / 100}
              placeholder={(total / 100).toFixed(2)}
              value={cash}
              onChange={(e) => setCash(e.target.value)}
            />
            {cash && (
              <strong>
                {Math.round(Number(cash) * 100) < total
                  ? "Still due"
                  : "Change due"}{" "}
                · {money(Math.abs(Math.round(Number(cash) * 100) - total))}
              </strong>
            )}
          </label>
        )}
        <label className="check">
          <input
            type="checkbox"
            checked={split}
            onChange={(e) => S(e.target.checked)}
          />
          Split payment
        </label>
        {split && (
          <>
            <label>
              First payment ({d.tenant.brand.currency || "INR"})
              <input
                required
                type="number"
                min=".01"
                step=".01"
                value={first}
                onChange={(e) => F(e.target.value)}
              />
            </label>
            <label>
              Remaining {money(total - Math.round(Number(first) * 100))}
              <select value={b} onChange={(e) => B(e.target.value as any)}>
                {methods.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
          </>
        )}
        <label className="check">
          <input
            type="checkbox"
            checked={qr}
            onChange={(e) => setQr(e.target.checked)}
          />
          Include digital receipt QR on bill
        </label>
        <details>
          <summary>Customer GSTIN, address & payment reference</summary>
          <div className="form mt">
            <label>
              Customer GSTIN
              <input
                value={gstin}
                aria-invalid={!!gstin.trim() && !validGstin(gstin)}
                maxLength={30}
                onChange={(e) => setGstin(e.target.value.toUpperCase())}
              />
            </label>
            <label>
              Billing address and PIN
              <input
                value={address}
                maxLength={180}
                onChange={(e) => setAddress(e.target.value)}
              />
            </label>
            <label>
              {a} reference
              <input
                value={ref}
                maxLength={80}
                onChange={(e) => setRef(e.target.value)}
              />
            </label>
            {split && (
              <label>
                {b} reference
                <input
                  value={ref2}
                  maxLength={80}
                  onChange={(e) => setRef2(e.target.value)}
                />
              </label>
            )}
          </div>
        </details>
        {upi > 0 && (
          <div className="pad">
            {d.tenant.brand.upi ? (
              <>
                <QR value={upiUri(d.tenant, upi)} size={182} />
                <p>
                  {d.tenant.brand.upi} · {money(upi)}
                </p>
                <a className="textbtn" href={upiUri(d.tenant, upi)}>
                  Pay in UPI app
                </a>
                <label key={upi} className="check">
                  <input type="checkbox" required />I verified receipt of{" "}
                  {money(upi)} in the merchant account.
                </label>
              </>
            ) : (
              <p className="error">
                Set the merchant UPI ID in workspace settings.
              </p>
            )}
          </div>
        )}
        {a !== "Cash" && (
          <small>
            Record payment after collection on your terminal or wallet.
          </small>
        )}
        {err && <p className="error">{err}</p>}
        <button
          className="btn primary"
          disabled={busy || (upi > 0 && !d.tenant.brand.upi)}
        >
          <Check size={15} />
          {busy ? "Completing…" : "Complete sale"}
        </button>
      </form>
    </>
  );
}
