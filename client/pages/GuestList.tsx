import { ticketNumber } from "../../shared/tickets";
import { confirmPdf, recipient, sendWaiting } from "./direct";
import { useEffect, useState } from "react";
import { api } from "../offline";
import { csv, download, useWS } from "../ui";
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
  providerStatus?: string;
  fields: { label: string; value: string; type?: string }[];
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
    [limit, setLimit] = useState(50),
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
        const result = await api(path, data);
        if (extra.direct && !result.queued)
          await sendWaiting(
            path,
            items[0].id,
            String(extra.channel),
            String(extra.to),
          );
        review([]);
        message(
          action === "send" || extra.direct
            ? (items.length === 1
                ? "PDF queued."
                : items.length + " delivery requests queued.") +
                " See Delivery for status."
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
    const to = r.to || r.recipient;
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
          {[r.channel, to, r.providerStatus || (r.state && statuses[r.state])]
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
            <TicketRecipient
              key={r.job || r.id}
              ticket={r}
              busy={busy}
              submit={(channel, address, direct) =>
                void act("stage", [r], {
                  channel,
                  to: address,
                  direct,
                  confirmed: direct,
                })
              }
            />
          )}
      </article>
    );
  }
  const visible = shown.slice(0, limit);
  const gates = new Map<string, Map<string, Ticket[]>>();
  if (view === "Entered")
    for (const r of visible) {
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
                  setLimit(50);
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
              onChange={(e) => {
                setLimit(50);
                find(e.target.value);
              }}
            />
            <button className="btn" disabled={busy} onClick={reload}>
              Refresh
            </button>
          </div>
          {view === "Entered" && shown.length > 0 && (
            <button
              className="btn"
              onClick={() =>
                csv("attendance.csv", [
                  [
                    "Event",
                    "Ticket",
                    "Gate",
                    "Admitted",
                    "Scanner",
                    "Admission (IST)",
                    "Synced (IST)",
                  ],
                  ...shown.map((r) => [
                    event.name,
                    ticketNumber(r.id),
                    r.gate,
                    r.admit,
                    r.scanner,
                    date(r.used_at),
                    date(r.reported_at),
                  ]),
                ])
              }
            >
              Export attendance ({shown.length})
            </button>
          )}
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
            : visible.map(card)}
          {visible.length < shown.length && (
            <button className="btn" onClick={() => setLimit(limit + 50)}>
              Show more tickets ({visible.length} of {shown.length})
            </button>
          )}
        </>
      )}
    </div>
  );
}

function TicketRecipient({
  ticket: r,
  busy,
  submit,
}: {
  ticket: Ticket;
  busy: boolean;
  submit: (channel: string, to: string, direct: boolean) => void;
}) {
  const { d } = useWS();
  const [channel, setChannel] = useState(
    r.channel ||
      (r.recipient && !r.recipient.includes("@") ? "WhatsApp" : "Email"),
  );
  const [error, setError] = useState("");
  const wa = channel === "WhatsApp";
  const value =
    r.channel === channel && r.to
      ? wa
        ? "+" + r.to
        : r.to
      : r.recipient && r.recipient.includes("@") !== wa
        ? r.recipient
        : r.fields.find((f) => f.type === (wa ? "tel" : "email"))?.value || "";
  return (
    <details>
      <summary>Send PDF or change recipient</summary>
      <form
        className="form mt"
        onSubmit={(e) => {
          e.preventDefault();
          const direct =
            (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") ===
            "direct";
          setError("");
          try {
            const address = recipient(
              channel,
              String(new FormData(e.currentTarget).get("to")),
            );
            if (
              direct &&
              !confirmPdf(
                "ticket " + r.number + (r.state === "sent" ? " again" : ""),
                channel,
                address,
              )
            )
              return;
            submit(channel, address, direct);
          } catch (e) {
            setError((e as Error).message);
          }
        }}
      >
        <label>
          Via
          <select
            value={channel}
            onChange={(e) => {
              setChannel(e.target.value);
              setError("");
            }}
          >
            <option>Email</option>
            <option value="WhatsApp">WhatsApp Business</option>
          </select>
        </label>
        <label>
          Recipient
          <input
            name="to"
            key={channel}
            type={wa ? "tel" : "email"}
            required
            defaultValue={value}
          />
        </label>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="actions wrap">
          <button disabled={busy} className="btn" value="stage">
            Add to waiting list
          </button>
          <button
            disabled={busy || !d.integrations[channel]}
            className="btn primary"
            value="direct"
          >
            Send directly via {wa ? "WhatsApp Business" : "email"}
          </button>
        </div>
        {!d.integrations[channel] && (
          <small>Connect a sender in Settings → PDF delivery.</small>
        )}
      </form>
    </details>
  );
}
