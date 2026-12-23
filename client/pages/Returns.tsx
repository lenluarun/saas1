import { useState } from "react";
import { money, type Sale } from "../../shared/model";
import { debitAmount, remaining, quoteReturn } from "../../shared/returns";
import { useWS } from "../ui";

export function Returns({ sale }: { sale: Sale }) {
  const { act, notice, close } = useWS();
  const [qty, setQty] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const available = remaining(sale).filter((l) => l.qty > 0);
  const items = available
    .map(({ product_id }) => ({
      product_id,
      qty: Number(qty[product_id] || 0),
    }))
    .filter((l) => l.qty !== 0);
  let quote: ReturnType<typeof quoteReturn> | undefined,
    problem = "";
  if (items.length) {
    try {
      quote = quoteReturn(sale, items);
    } catch (e) {
      problem = (e as Error).message;
    }
  }
  const amount = quote?.total;
  return (
    <details className="guest mt noprint">
      <summary>Return items or start an exchange</summary>
      <form
        className="form mt"
        onSubmit={async (e) => {
          e.preventDefault();
          if (
            !quote ||
            busy ||
            !confirm(
              "Record " +
                money(quote.total) +
                " against " +
                sale.reference +
                " and restore the selected stock? Verify any external refund separately.",
            )
          )
            return;
          setBusy(true);
          setError("");
          try {
            const note = await act("returnItems", {
              id: sale.id,
              items,
              amount,
              confirmed: true,
              revision: sale.credits?.length || 0,
            });
            close();
            notice(
              "Credit note " +
                note.reference +
                " recorded. For an exchange, select it at the next checkout.",
            );
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <p>
          Enter the quantities to put back in stock. Prices, discounts and tax
          come from the original invoice.
        </p>
        {available.map((l) => (
          <label key={l.product_id}>
            {l.name} · {l.qty} {l.unit} remaining
            <input
              type="number"
              min={0}
              max={l.qty}
              step={l.unit === "kg" || !Number.isInteger(l.qty) ? 0.001 : 1}
              placeholder="0"
              value={qty[l.product_id] || ""}
              onChange={(e) =>
                setQty({ ...qty, [l.product_id]: e.target.value })
              }
            />
          </label>
        ))}
        <button
          type="button"
          className="btn"
          onClick={() =>
            setQty(
              Object.fromEntries(
                available.map((l) => [l.product_id, String(l.qty)]),
              ),
            )
          }
        >
          Select all remaining
        </button>
        {quote && (
          <div aria-live="polite">
            <strong>Refund {money(quote.total)}</strong>
            <p>
              Discount allocated {money(quote.discount)} · Tax included{" "}
              {money(quote.tax)} · Reverse {quote.points} points
            </p>
            {quote.payments.map((p) => (
              <div key={p.method}>
                {p.method} · {money(p.amount)}
              </div>
            ))}
          </div>
        )}
        <small>
          Store credit returns to the customer’s balance. Handle cash and
          provider refunds separately. For an exchange, link this credit note to
          a new sale at checkout.
        </small>
        {(problem || error) && (
          <p className="error" role="alert">
            {problem || error}
          </p>
        )}
        <button className="btn primary" disabled={!quote || busy}>
          Record return and issue credit note
        </button>
      </form>
    </details>
  );
}

export function DebitAdjustment({ sale }: { sale: Sale }) {
  const { act, notice, close } = useWS();
  const [product, select] = useState("");
  const [value, setValue] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const item = remaining(sale).find(
    (l) => l.product_id === product && l.qty > 0,
  );
  const paise = Math.round(Number(value) * 100);
  const amount =
    item &&
    /^\d+(\.\d{1,2})?$/.test(value) &&
    paise > 0 &&
    paise <= 100000000 &&
    Number.isInteger(item.tax) &&
    item.tax >= 0 &&
    item.tax <= 10000
      ? debitAmount(paise, item.tax)
      : undefined;
  return (
    <details className="guest mt noprint">
      <summary>Issue a debit note</summary>
      <form
        className="form mt"
        onSubmit={async (e) => {
          e.preventDefault();
          if (
            !amount ||
            busy ||
            !confirm(
              "Record an unpaid debit note for " +
                money(amount.total) +
                " against " +
                sale.reference +
                "? No payment will be taken.",
            )
          )
            return;
          setBusy(true);
          try {
            const note = await act("debitNote", {
              id: sale.id,
              product_id: product,
              reason,
              taxable: paise,
              amount: amount.total,
              confirmed: true,
              revision: sale.debits?.length || 0,
            });
            close();
            notice(note.reference + " recorded. No payment collected.");
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <small>
          Record an undercharge separately at the original item’s tax rate. The
          original sale and its payments stay unchanged. Collect and reconcile
          separately.
        </small>
        <label>
          Original item
          <select
            required
            value={product}
            onChange={(e) => select(e.target.value)}
          >
            <option value="">Select item</option>
            {remaining(sale)
              .filter((l) => l.qty > 0)
              .map((l) => (
                <option value={l.product_id} key={l.product_id}>
                  {l.name} · {l.tax / 100}%
                </option>
              ))}
          </select>
        </label>
        <label>
          Additional taxable amount (₹)
          <input
            type="number"
            value={value}
            required
            min="0.01"
            max="1000000"
            step="0.01"
            onChange={(e) => setValue(e.target.value)}
          />
        </label>
        <label>
          Reason shown to the customer
          <input
            required
            minLength={3}
            maxLength={150}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </label>
        {amount && (
          <p>
            Tax {money(amount.tax)} · Additional amount due{" "}
            {money(amount.total)}
          </p>
        )}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <button className="btn primary" disabled={!amount || busy}>
          Confirm debit note
        </button>
      </form>
    </details>
  );
}
