import { useEffect, useState } from "react";
import { api } from "../offline";
import { download, useWS } from "../ui";
import type { EventRow } from "../../shared/model";

type Ticket = {
  id: string;
  holder: string;
  buyerName?: string;
  recipient: string;
  issued_by?: string;
  number: string;
  admit: number;
  tier: string;
  payment?: string;
  gate?: string;
  scanner?: string;
  scanner_id?: string;
  used_at?: string;
  reported_at?: string;
  issued_at?: string;
  state?: string;
  job?: string;
  to?: string;
  channel?: string;
  fields: { label: string; value: string }[];
};
const date = (s?: string) =>
  s
    ? new Date(s).toLocaleString("en-IN", {
        timeZone: "Asia/Kolkata",
        dateStyle: "medium",
        timeStyle: "medium",
      }) + " IST"
    : "";
const statuses: Record<string, string> = {
  draft: "Draft",
  waiting: "Waiting",
  pending: "Queued",
  sending: "Sending",
  google: "Google queued",
  leased: "Google sending",
  sent: "Sent",
  failed: "Failed",
  cancelled: "Removed",
};
export function GuestList({ event }: { event: EventRow }) {
  const { d } = useWS(),
    path = "/dispatch/" + event.id;
  const [rows, list] = useState<Ticket[]>([]),
    [view, select] = useState("All"),
    [search, find] = useState(""),
    [busy, setBusy] = useState(true),
    [msg, message] = useState(""),
    [error, err] = useState(""),
    [sending, review] = useState<Ticket[]>([]);
  async function reload() {
    try {
      err("");
      list(await api(path));
    } catch (e: any) {
      err(e.message);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void reload();
  }, []);
  const groups: Record<string, Ticket[]> = {
    All: rows,
    Entered: rows.filter((r) => r.used_at),
    "Not entered": rows.filter((r) => !r.used_at),
    "Waiting list": rows.filter((r) => r.state === "waiting"),
    Drafts: rows.filter((r) => r.state === "draft"),
    Delivery: rows.filter(
      (r) => r.state && !["draft", "waiting", "cancelled"].includes(r.state),
    ),
  };
  const shown = groups[view].filter((r) =>
    [
      r.number,
      r.holder,
      r.buyerName,
      r.gate,
      r.scanner,
      r.recipient,
      r.to,
      r.tier,
    ]
      .join(" ")
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  async function act(
    action: string,
    items: Ticket[],
    extra: Record<string, unknown> = {},
  ) {
    if (busy) return;
    const data = {
      action,
      ids: items.map((r) => r.id),
      jobs: items.map((r) => r.job).filter(Boolean),
      ...extra,
    };
    if (
      action === "delete" &&
      !confirm(
        "Remove this delivery from the list? The ticket will remain valid.",
      )
    )
      return;
    try {
      setBusy(true);
      err("");
      message("");
      if (action === "file") {
        const response = await fetch("/api" + path, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        });
        if (!response.ok) throw Error((await response.json()).error);
        download("Ticket-" + items[0].number + ".pdf", await response.blob());
      } else {
        await api(path, data);
        review([]);
        message(
          action === "send"
            ? items.length +
                " delivery requests queued. See Delivery for status."
            : action === "stage"
              ? "Added to waiting list."
              : "List updated.",
        );
      }
      await reload();
    } catch (e: any) {
      err(e.message);
    } finally {
      setBusy(false);
    }
  }
  function card(r: Ticket) {
    const email = r.fields.find((f) => f.value?.includes("@"))?.value || "",
      phone =
        r.fields.find((f) => /^[+\d][\d ()-]{6,24}$/.test(f.value))?.value ||
        "";
    const to = r.to || r.recipient || email || phone || "";
    const canSend =
      !r.used_at && Date.parse(event.ends_at) > Date.now() && !event.deleted_at;
    return (
      <article className="guest" key={r.id}>
        <div className="receiptbar">
          <b>{r.holder || r.buyerName || "Guest"}</b>
          <code>{r.number}</code>
        </div>
        <div>
          {r.tier} · Admit {r.admit} · {r.used_at ? "Entered" : "Not entered"}
        </div>
        <small>
          {[
            r.buyerName && "Buyer " + r.buyerName,
            r.payment,
            r.issued_by && "Issued by " + r.issued_by,
            date(r.issued_at),
          ]
            .filter(Boolean)
            .join(" · ")}
        </small>
        {r.used_at && (
          <p>
            {r.gate || "Gate unavailable"} ·{" "}
            {r.scanner || "Scanner not recorded"} ·{" "}
            {date(r.reported_at || r.used_at)}
            {r.reported_at && <small>Offline · Synced {date(r.used_at)}</small>}
          </p>
        )}
        {r.fields.length > 0 && (
          <details>
            <summary>Registration details</summary>
            {r.fields.map((f) => (
              <div key={f.label}>
                <b>{f.label}</b> {f.value || "—"}
              </div>
            ))}
          </details>
        )}
        <small>
          {[r.channel, to, r.state && statuses[r.state]]
            .filter(Boolean)
            .join(" · ")}
        </small>
        <div className="actions wrap">
          {canSend && (
            <button
              className="btn"
              disabled={busy}
              onClick={() => act("file", [r])}
            >
              Ticket PDF
            </button>
          )}
          {r.state === "waiting" && (
            <>
              <button
                className="btn"
                disabled={busy}
                onClick={() => act("draft", [r])}
              >
                Move to drafts
              </button>
              {canSend && (
                <button className="btn primary" onClick={() => review([r])}>
                  Review send
                </button>
              )}
            </>
          )}
          {["draft", "failed"].includes(r.state || "") && canSend && (
            <button
              className="btn"
              disabled={busy}
              onClick={() => act("waiting", [r])}
            >
              Move to waiting list
            </button>
          )}
          {["draft", "waiting", "failed"].includes(r.state || "") && (
            <button
              className="btn"
              disabled={busy}
              onClick={() => act("delete", [r])}
            >
              Delete delivery
            </button>
          )}
        </div>
        {canSend &&
          !["pending", "google", "sending", "leased"].includes(
            r.state || "",
          ) && (
            <details>
              <summary>
                {r.state === "waiting"
                  ? "Change recipient"
                  : "Prepare PDF delivery"}
              </summary>
              <form
                className="form mt"
                onSubmit={(e) => {
                  e.preventDefault();
                  const form = new FormData(e.currentTarget);
                  void act("stage", [r], {
                    to: form.get("to"),
                    channel: form.get("channel"),
                  });
                }}
              >
                <label>
                  Via
                  <select
                    name="channel"
                    defaultValue={
                      to && !to.includes("@") ? "WhatsApp" : "Email"
                    }
                    onChange={(e) => {
                      const input = e.target.form?.elements.namedItem(
                        "to",
                      ) as HTMLInputElement;
                      input.value =
                        e.target.value === "WhatsApp"
                          ? phone
                          : email || r.recipient;
                    }}
                  >
                    <option>Email</option>
                    <option>WhatsApp</option>
                  </select>
                </label>
                <label>
                  Recipient
                  <input name="to" required defaultValue={to} />
                </label>
                <button className="btn">Add to waiting list</button>
              </form>
            </details>
          )}
      </article>
    );
  }
  const gates = new Map<string, Map<string, Ticket[]>>();
  if (view === "Entered")
    for (const r of shown) {
      const g = r.gate || "Gate unavailable",
        u =
          (r.scanner || "Scanner not recorded") +
          (r.scanner_id ? " · " + r.scanner_id.slice(-6) : "");
      if (!gates.has(g)) gates.set(g, new Map());
      const group = gates.get(g)!;
      group.set(u, [...(group.get(u) || []), r]);
    }
  return (
    <div className="guestlist">
      <h2>{event.name}</h2>
      <p className="muted">
        {rows.length} tickets ·{" "}
        {groups.Entered.reduce((n, r) => n + r.admit, 0)} people admitted
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {msg && <p role="status">{msg}</p>}
      {sending.length ? (
        <div className="guest">
          <h3>Confirm PDF delivery</h3>
          <p>
            Each person receives only their own ticket. This sends{" "}
            {sending.length} messages.
          </p>
          {sending.map((r) => (
            <div key={r.id}>
              {r.number} · {r.channel} · {r.to}
            </div>
          ))}
          <div className="actions wrap">
            <button className="btn" onClick={() => review([])}>
              Cancel
            </button>
            <button
              disabled={busy}
              className="btn primary"
              onClick={() => act("send", sending, { confirmed: true })}
            >
              Confirm and send {sending.length}
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="actions wrap">
            {Object.entries(groups).map(([name, group]) => (
              <button
                key={name}
                className={"btn " + (view === name ? "primary" : "")}
                onClick={() => {
                  select(name);
                  message("");
                }}
              >
                {name} ({group.length})
              </button>
            ))}
          </div>
          <div className="actions wrap mt">
            <input
              aria-label="Search tickets"
              placeholder="Name, ticket, gate or scanner"
              value={search}
              onChange={(e) => find(e.target.value)}
            />
            <button className="btn" disabled={busy} onClick={reload}>
              Refresh
            </button>
          </div>
          {view === "Waiting list" && (
            <div className="guest">
              <small>
                Only the matching waiting list will be sent, up to 100 at a
                time. Drafts stay here.{" "}
                {(!d.integrations.Email || !d.integrations.WhatsApp) &&
                  "Connect delivery providers in Settings."}
              </small>
              <button
                disabled={busy || !shown.length}
                className="btn primary"
                onClick={() => review(shown.slice(0, 100))}
              >
                Review and send {Math.min(shown.length, 100)}
              </button>
            </div>
          )}
          {!shown.length && (
            <p className="muted mt">
              {busy ? "Loading tickets…" : "No tickets in this list."}
            </p>
          )}
          {view === "Entered"
            ? Array.from(gates, ([gate, staff]) => (
                <section className="guest" key={gate}>
                  <h3>{gate}</h3>
                  {Array.from(staff, ([name, items]) => (
                    <details key={name} open>
                      <summary>
                        {name} · {items.length} tickets ·{" "}
                        {items.reduce((n, r) => n + r.admit, 0)} people
                      </summary>
                      {items.map(card)}
                    </details>
                  ))}
                </section>
              ))
            : shown.map(card)}
        </>
      )}
    </div>
  );
}
