import { useState, useEffect, useRef } from "react";
import { googleScript } from "../../shared/google";
import { googleExtraPrice } from "../../shared/workspacePlans";
import { money } from "../../shared/model";
import { api } from "../offline";
import { download, useWS } from "../ui";
type Account = {
  id: string;
  label: string;
  active: boolean;
  pending: boolean;
  allowed: boolean;
  mail: boolean;
  synced?: string;
  lastSeen?: string;
  pendingUntil?: string;
  expires?: string;
  book?: string;
  folder?: string;
  lastFailure?: string;
  counts?: Record<string, number>;
  mailPausedUntil?: string;
};
type Status = {
  plan: string;
  limit: number | null;
  extras: number;
  accounts: Account[];
};
export function Google() {
  const { refresh } = useWS(),
    [info, I] = useState<Status>(),
    [script, S] = useState<{ id: string; code: string }>(),
    [target, select] = useState(""),
    [error, E] = useState(""),
    [busy, B] = useState(false),
    [copied, C] = useState(false);
  const sequence = useRef(0);
  const load = async () => {
    const current = ++sequence.current;
    try {
      const status: Status = await api("/workspace");
      if (current !== sequence.current) return;
      if (!status.accounts)
        throw Error("Account settings are updating. Try again shortly.");
      I(status);
      S((prev) =>
        status.accounts.some((w) => w.pending && w.id === prev?.id)
          ? prev
          : undefined,
      );
      E("");
      const active = (s?: Status) =>
        s?.accounts.some((w) => w.active && w.allowed && w.mail) ?? false;
      if (active(status) !== active(info)) await refresh();
    } catch (e: any) {
      if (current === sequence.current) E(e.message);
    }
  };
  useEffect(() => {
    void load();
    return () => {
      ++sequence.current;
    };
  }, []);
  useEffect(() => {
    const timer = setInterval(
      () => {
        if (!document.hidden) void load();
      },
      info?.accounts.some((w) => w.pending) ? 15000 : 60000,
    );
    return () => clearInterval(timer);
  }, [info]);
  const accounts = info?.accounts || [];
  const canAdd = info && (info.limit === null || accounts.length < info.limit);
  const selected = accounts.find((a) => a.id === target);
  const primary = accounts.find((a) => a.mail && a.active && a.allowed);
  return (
    <section className="card compact pad">
      <h2>Google Workspace</h2>
      {info && (
        <>
          <p>
            <strong>
              {info.plan} · {accounts.length} connected or pending
            </strong>{" "}
            ·{" "}
            {info.limit === null
              ? "Unlimited accounts"
              : info.limit === 0
                ? "No new connections"
                : info.limit +
                  " account" +
                  (info.limit === 1 ? "" : "s") +
                  " available on this plan"}
          </p>
          {info.plan === "Growth" && (
            <p>
              One account included · {info.extras} paid extras.{" "}
              <a href="/contact?plan=Growth&addon=google">
                Request another account for {money(googleExtraPrice, 0)}/month
              </a>
              . The platform owner activates it after payment.
            </p>
          )}
          {info.limit === 0 && (
            <p>
              Free does not include Google Workspace.{" "}
              {accounts.some((w) => w.allowed)
                ? "Your original connection stays available until expiry or disconnection. "
                : ""}
              <a href="/pricing">Compare plans</a>
            </p>
          )}
          {info.limit !== 0 && !canAdd && info.plan !== "Growth" && (
            <p>
              All slots are in use. Disconnect an account or{" "}
              <a href="/pricing">compare plans</a>.
            </p>
          )}
          <p>
            Each account gets its own private Drive folder and spreadsheet with
            customer and sales data. Only connect trusted accounts. Sheets sync
            every 30 minutes.
          </p>
          <p>
            Mail runs every five minutes. The first available sender handles
            confirmed PDFs. If it runs out of quota or rejects a send, another
            enabled account can take over. Check uncertain deliveries before
            retrying.
          </p>
          {accounts.map((w) => {
            const late =
              w.active &&
              Date.now() - Date.parse(w.synced || w.lastSeen || "") >
                65 * 60000;
            return (
              <div className="guest" key={w.id}>
                <h3>{w.label}</h3>
                <b>
                  {!w.allowed
                    ? "Paused by plan"
                    : w.pending
                      ? "Awaiting setup"
                      : !w.mail
                        ? "Sheets only"
                        : w.id === primary?.id
                          ? "Primary sender"
                          : "Backup sender"}
                </b>
                {w.pending && w.pendingUntil && (
                  <p>
                    Run installLenlu before{" "}
                    {new Date(w.pendingUntil).toLocaleTimeString()}.
                  </p>
                )}
                {w.active && (
                  <p>
                    {w.synced
                      ? "Last sync " + new Date(w.synced).toLocaleString()
                      : "First sync pending"}{" "}
                    · Expires {new Date(w.expires!).toLocaleDateString()}
                  </p>
                )}
                {w.lastSeen && (
                  <p>Last contact {new Date(w.lastSeen).toLocaleString()}</p>
                )}
                {w.mailPausedUntil &&
                  Date.parse(w.mailPausedUntil) > Date.now() && (
                    <p>Sender unavailable. Waiting for the next quota check.</p>
                  )}
                {(late || w.lastFailure) && (
                  <p className="error">
                    Check Executions in Apps Script, then run refreshLenlu.
                  </p>
                )}
                {w.counts && (
                  <details>
                    <summary>
                      {Object.keys(w.counts).length} data tabs and Summary
                      synced
                    </summary>
                    <div className="integrationgrid">
                      {Object.entries(w.counts).map(([k, n]) => (
                        <p key={k}>
                          {k} · {n.toLocaleString("en-IN")}
                        </p>
                      ))}
                    </div>
                  </details>
                )}
                <div className="actions wrap">
                  {w.folder && (
                    <a
                      className="btn"
                      target="_blank"
                      rel="noreferrer"
                      href={
                        "https://drive.google.com/drive/folders/" + w.folder
                      }
                    >
                      Open Drive folder
                    </a>
                  )}
                  {w.book && (
                    <a
                      className="btn"
                      target="_blank"
                      rel="noreferrer"
                      href={"https://docs.google.com/spreadsheets/d/" + w.book}
                    >
                      Open spreadsheet
                    </a>
                  )}
                  <button
                    className="btn"
                    disabled={busy}
                    onClick={() => select(w.id)}
                  >
                    {w.pending ? "Cancel setup" : "Disconnect"} {w.label}
                  </button>
                </div>
              </div>
            );
          })}
        </>
      )}
      <button className="btn" onClick={load} disabled={busy}>
        Check connection
      </button>
      <details>
        <summary>Fix “Google sync disconnected”</summary>
        <p>
          Run installLenlu in the new project if setup is pending. Otherwise run
          refreshLenlu in the original project. A copy has no saved key. For a
          lost key, review pending mail first, then disconnect the account and
          generate a new script.
        </p>
      </details>
      {(selected || canAdd) && (
        <form
          className="form mt"
          key={selected?.id || "new"}
          onSubmit={async (e) => {
            e.preventDefault();
            if (busy) return;
            const form = e.currentTarget,
              f = new FormData(form);
            if (
              selected &&
              !confirm(
                "Revoke " +
                  selected.label +
                  "? Its existing Drive files remain. Check any in-flight deliveries before retrying.",
              )
            )
              return;
            if (
              !selected &&
              script &&
              !confirm(
                "Copy or download the current script first. Starting another setup will hide its one-use code. Continue?",
              )
            )
              return;
            sequence.current++;
            B(true);
            E("");
            C(false);
            try {
              const mail = f.has("mail");
              const r = await api("/workspace", {
                action: selected ? "disconnect" : "connect",
                accountId: selected?.id,
                label: f.get("label") || undefined,
                password: f.get("password"),
                mail,
              });
              form.reset();
              if (r.key)
                S({
                  id: r.id,
                  code: googleScript(location.origin, r.key, mail),
                });
              select("");
              await load();
            } catch (e: any) {
              E(e.message);
            } finally {
              B(false);
            }
          }}
        >
          <h3>
            {selected ? "Disconnect " + selected.label : "Add a Google account"}
          </h3>
          {!selected && (
            <>
              <label>
                Account label
                <input
                  name="label"
                  required
                  maxLength={80}
                  placeholder="Sales team or account email"
                />
              </label>
              <label className="check">
                <input name="mail" type="checkbox" />
                Use this Google account to send confirmed PDFs
              </label>
            </>
          )}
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
            <button disabled={busy} className="btn primary">
              {selected ? "Confirm disconnection" : "Generate private script"}
            </button>
            {selected && (
              <button type="button" className="btn" onClick={() => select("")}>
                Cancel
              </button>
            )}
          </div>
        </form>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {script && (
        <div className="guest">
          <h3>Finish within 15 minutes</h3>
          <p>
            1. Sign in to the intended Google account. Copy this one-use script
            into a new private project at{" "}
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
                  await navigator.clipboard.writeText(script.code);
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
                download(
                  "Lenlu.gs",
                  new Blob([script.code], { type: "text/plain" }),
                )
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
