import { useState, useEffect } from "react";
import { api } from "../offline";
import { useWS } from "../ui";

export function Delivery() {
  const { d, refresh } = useWS();
  const [data, setData] = useState<any>(),
    [error, setError] = useState(""),
    [note, setNote] = useState(""),
    [busy, setBusy] = useState(false),
    [page, setPage] = useState(0);
  const [kind, setKind] = useState("WhatsApp");
  const load = async (n = 0) => {
    try {
      const info = await api("/delivery?page=" + n);
      setData(info);
      setPage(n);
      setError("");
    } catch (e: any) {
      setError(e.message);
    }
  };
  useEffect(() => {
    void load();
  }, []);
  const wa = kind === "WhatsApp";
  return (
    <section className="card pad compact delivery-panel">
      <h2>PDF delivery</h2>
      <p>
        Verify your sender without sending a message. Only confirmed deliveries
        go to recipients.
      </p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {!data ? (
        <button className="btn" onClick={() => load()}>
          Reload delivery settings
        </button>
      ) : (
        <>
          <div className="actions wrap">
            {["WhatsApp", "Email"].map((k) => (
              <button
                className={"btn " + (kind === k ? "primary" : "")}
                key={k}
                aria-pressed={k === kind}
                disabled={busy}
                onClick={() => {
                  setKind(k);
                  setError("");
                  setNote("");
                }}
              >
                {k}
              </button>
            ))}
          </div>
          <form
            key={kind}
            autoComplete="off"
            className="form mt"
            onSubmit={async (e) => {
              e.preventDefault();
              if (busy) return;
              const form = e.currentTarget;
              const action = (
                e.nativeEvent as SubmitEvent
              ).submitter?.getAttribute("value");
              if (!action) return;
              const { password, ...fields } = Object.fromEntries(
                new FormData(form),
              );
              const settings = Object.fromEntries(
                Object.entries(fields).filter(([, v]) => v),
              );
              if (
                action === "save" &&
                !window.confirm(
                  "Verify and replace " +
                    kind +
                    " settings for " +
                    d.tenant.name +
                    "? Pending messages will use this connection.",
                )
              )
                return;
              setBusy(true);
              setError("");
              setNote("");
              try {
                const r = await api("/delivery/connect", {
                  kind,
                  password,
                  action,
                  ...(action === "save"
                    ? { settings: { ...settings, kind } }
                    : {}),
                });
                setNote(r.message);
                form.reset();
                await load();
                await refresh();
              } catch (e: any) {
                setError(e.message);
              } finally {
                setBusy(false);
              }
            }}
          >
            {wa ? (
              <p>
                {data.phone
                  ? "Phone number ID " + data.phone
                  : "No WhatsApp number set"}{" "}
                ·{" "}
                {data.template
                  ? data.template + " / " + data.language
                  : "Session messages only"}{" "}
                · {data.webhook ? "Receipts enabled" : "No delivery receipts"}
              </p>
            ) : (
              <p>
                {data.google
                  ? "Google Workspace handles email. SMTP will only be used if Google mail is disabled."
                  : data.smtp
                    ? "SMTPS configured"
                    : "No SMTP sender set"}{" "}
                {data.sender}
              </p>
            )}
            <label>
              Owner password
              <input
                type="password"
                required
                name="password"
                autoComplete="current-password"
              />
            </label>
            {(wa ? data.phone : data.smtp) && (
              <button className="btn" disabled={busy} value="check">
                Check saved connection
              </button>
            )}
            <details>
              <summary>
                {wa ? "Configure WhatsApp Business" : "Configure secure email"}
              </summary>
              <div className="form mt">
                {wa ? (
                  <>
                    <label>
                      Business account ID
                      <input
                        inputMode="numeric"
                        name="business"
                        defaultValue={data.business}
                      />
                    </label>
                    <label>
                      Phone number ID
                      <input
                        inputMode="numeric"
                        name="phone"
                        defaultValue={data.phone}
                      />
                    </label>
                    <label>
                      Access token
                      <input
                        type="password"
                        name="token"
                        autoComplete="new-password"
                      />
                    </label>
                    <small>
                      Use a Meta token with WhatsApp management and messaging
                      access. You can send a PDF in an open conversation. For
                      messages outside that window, choose an approved template
                      with a document header, one body variable {"{{1}}"} for
                      the message and no buttons.
                    </small>
                    <label>
                      Approved template name (optional)
                      <input name="template" defaultValue={data.template} />
                    </label>
                    <label>
                      Template language
                      <input
                        name="language"
                        defaultValue={data.language || "en_US"}
                      />
                    </label>
                    <details>
                      <summary>Delivery and read receipts</summary>
                      <p>
                        In Meta, subscribe to messages using this callback and
                        the same verification token.
                      </p>
                      <code>
                        {location.origin}/webhooks/whatsapp/{d.tenant.id}
                      </code>
                      <label>
                        Meta app secret
                        <input
                          type="password"
                          name="appSecret"
                          autoComplete="new-password"
                        />
                      </label>
                      <label>
                        Private verification token
                        <input
                          type="password"
                          name="verify"
                          autoComplete="new-password"
                        />
                      </label>
                    </details>
                    <small>
                      Enter both webhook credentials on each update to keep
                      receipts enabled. Leaving both empty turns them off.
                    </small>
                  </>
                ) : (
                  <>
                    <label>
                      Mail provider
                      <select name="host">
                        <option value="smtp.gmail.com">Google · Gmail</option>
                        <option value="smtp.zoho.in">Zoho India</option>
                        <option value="smtp.zoho.com">Zoho</option>
                      </select>
                    </label>
                    <label>
                      Sender email
                      <input
                        type="email"
                        name="address"
                        defaultValue={data.sender}
                      />
                    </label>
                    <label>
                      Mail app password
                      <input
                        name="appPassword"
                        type="password"
                        autoComplete="new-password"
                      />
                    </label>
                    <small>
                      Use a provider-issued app password without spaces. Gmail
                      users can also connect from Google Workspace.
                    </small>
                  </>
                )}
                <button className="btn primary" disabled={busy} value="save">
                  Verify and save
                </button>
              </div>
            </details>
            <span role="status">{busy ? "Checking…" : note}</span>
          </form>
          <div className="receiptbar wrap">
            <h3>Delivery history</h3>
            <button className="btn" disabled={busy} onClick={() => load(page)}>
              Refresh history
            </button>
          </div>
          <small>
            Sent means the provider accepted the document. Delivered and read
            depend on WhatsApp receipts.
          </small>
          {!data.rows.length && <p>No PDF deliveries yet.</p>}
          {data.rows.map((r: any) => (
            <details key={r.id} className="guest">
              <summary>
                {r.kind} · {r.providerStatus || r.state} · {r.payload.filename}
              </summary>
              <p>
                {new Date(r.created_at).toLocaleString()} ·{" "}
                {r.payload.to || "Recipient removed"}
              </p>
              <b>{r.payload.subject}</b>
              <p style={{ whiteSpace: "pre-line" }}>{r.payload.message}</p>
              {r.problem && <p className="error">{r.problem}</p>}
              {r.state === "failed" && (
                <button
                  className="btn"
                  disabled={busy}
                  onClick={async () => {
                    if (
                      !confirm(
                        "Check the provider first to avoid duplicates. Retry " +
                          r.payload.filename +
                          " to " +
                          r.payload.to +
                          "?",
                      )
                    )
                      return;
                    setBusy(true);
                    try {
                      await api("/delivery/retry", {
                        id: r.id,
                        confirmed: true,
                      });
                      await load(page);
                      setNote("Retry queued");
                    } catch (e: any) {
                      setError(e.message);
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Retry PDF delivery
                </button>
              )}
            </details>
          ))}
          <div className="actions wrap">
            {page > 0 && (
              <button className="btn" onClick={() => load(page - 1)}>
                Newer deliveries
              </button>
            )}
            {data.more && (
              <button className="btn" onClick={() => load(page + 1)}>
                Older deliveries
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
