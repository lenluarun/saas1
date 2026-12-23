import { useState, useEffect } from "react";
import { googleScript } from "../../shared/google";
import { api } from "../offline";
import { download, useWS } from "../ui";
export function Google() {
  const { refresh } = useWS(),
    [info, I] = useState<any>({}),
    [script, S] = useState(""),
    [mail, M] = useState(false),
    [error, E] = useState(""),
    [busy, B] = useState(false),
    [copied, C] = useState(false);
  const load = async () => {
    try {
      const status = await api("/workspace");
      I(status);
      if (!status.pending) S("");
      E("");
      await refresh();
    } catch (e: any) {
      E(e.message);
    }
  };
  useEffect(() => {
    void load();
  }, []);
  useEffect(() => {
    if (!info.pending && !(info.active && !info.synced)) return;
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, 15000);
    return () => clearInterval(timer);
  }, [info.pending, info.active, info.synced]);
  const overdue =
    info.active &&
    Date.now() - Date.parse(info.lastSeen || info.synced) > 65 * 60000;
  return (
    <section className="card compact pad">
      <h2>Google Workspace</h2>
      <p>
        Keep a private, read-only copy of business records in your Google Drive.
        Lenlu remains the source of record. Each branch connects separately.
      </p>
      <div className="guest">
        <b>
          {info.active
            ? "Connected"
            : info.pending
              ? "Awaiting Google setup"
              : "Disconnected"}
        </b>
        {info.active && (
          <p>
            {info.mail ? "Mail enabled" : "Sheets only"} ·{" "}
            {info.synced
              ? "Last sync " + new Date(info.synced).toLocaleString()
              : "First sync pending"}{" "}
            · Expires {new Date(info.expires).toLocaleDateString()}
          </p>
        )}
        {info.pending && (
          <p>
            Run installLenlu by{" "}
            {new Date(info.pendingUntil).toLocaleTimeString()}. This page checks
            automatically.
          </p>
        )}
        {info.lastSeen && (
          <p>Last contact {new Date(info.lastSeen).toLocaleString()}</p>
        )}
        {(overdue || info.lastFailure) && (
          <p role="alert" className="error">
            {info.lastFailure
              ? "The last script run reported a problem."
              : "No recent sync signal."}{" "}
            Check Executions in Apps Script and run refreshLenlu to try again.
          </p>
        )}
        {info.counts && (
          <details>
            <summary>
              {Object.keys(info.counts).length} data tabs and Summary synced
            </summary>
            <div className="integrationgrid">
              {Object.entries(info.counts).map(([name, n]) => (
                <p key={name}>
                  {name} · {Number(n).toLocaleString("en-IN")}
                </p>
              ))}
            </div>
          </details>
        )}
        {info.folder && (
          <a
            className="btn"
            target="_blank"
            rel="noreferrer"
            href={"https://drive.google.com/drive/folders/" + info.folder}
          >
            Open Drive folder
          </a>
        )}
        {info.book && (
          <a
            className="btn"
            target="_blank"
            rel="noreferrer"
            href={"https://docs.google.com/spreadsheets/d/" + info.book}
          >
            Open spreadsheet
          </a>
        )}
        <button className="btn" onClick={load}>
          Check connection
        </button>
      </div>
      <p>
        Sync every 30 minutes to separate tabs for events, tickets, attendance,
        stock, sales, invoices and activity. The workbook contains customer
        contact details. Keep it private and use a dedicated Google account.
      </p>
      {info.active && (
        <p>
          Run refreshLenlu in the latest script for an immediate snapshot.
          Replacing a connection stops pending Google deliveries.
        </p>
      )}
      <form
        className="form mt"
        onSubmit={async (e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const action =
            (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") ||
            "connect";
          if (
            !confirm(
              action === "disconnect"
                ? "Revoke access and stop pending Google deliveries? Your existing Sheets files will remain."
                : "Generate a private connection for this store? This will replace the current connection and stop its pending deliveries.",
            )
          )
            return;
          B(true);
          E("");
          C(false);
          try {
            const r = await api("/workspace", {
              action,
              mail,
              password: new FormData(form).get("password"),
            });
            form.reset();
            S(r.key ? googleScript(location.origin, r.key, mail) : "");
            await load();
          } catch (e: any) {
            E(e.message);
          } finally {
            B(false);
          }
        }}
      >
        <label className="check">
          <input
            type="checkbox"
            checked={mail}
            onChange={(e) => M(e.target.checked)}
          />
          Use my Google account to send confirmed PDFs every five minutes
          instead of SMTP
        </label>
        <label>
          Owner password
          <input
            required
            type="password"
            name="password"
            autoComplete="current-password"
          />
        </label>
        <div className="actions wrap">
          <button disabled={busy} className="btn primary" value="connect">
            Generate private script
          </button>
          {(info.active || info.pending) && (
            <button disabled={busy} className="btn" value="disconnect">
              Disconnect
            </button>
          )}
        </div>
      </form>
      {error && <p className="error">{error}</p>}
      {script && (
        <div className="guest">
          <h3>Finish within 15 minutes</h3>
          <p>
            1. Copy this one-use script into a new private project at{" "}
            <a
              target="_blank"
              rel="noreferrer"
              href="https://script.google.com/home/projects/create"
            >
              Google Apps Script
            </a>
            . Never share the script or its project.
          </p>
          <div className="actions wrap">
            <button
              className="btn primary"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(script);
                  C(true);
                } catch {
                  E("Download the script and copy the text.");
                }
              }}
            >
              {copied ? "Copied" : "Copy script"}
            </button>
            <button
              className="btn"
              onClick={() =>
                download("Lenlu.gs", new Blob([script], { type: "text/plain" }))
              }
            >
              Download script
            </button>
          </div>
          <p>
            2. Save and run <b>installLenlu</b>. Review and authorize Drive,
            Sheets, scheduled triggers, external requests and mail if enabled.
            The script connects to this business over MCP and creates its own
            Drive folder.
          </p>
          <p>
            3. Check for 19 tabs and Summary above. Run <b>stopLenlu</b> in Apps
            Script when disconnecting to remove the scheduled trigger.
          </p>
        </div>
      )}
    </section>
  );
}
