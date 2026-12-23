import { api } from "../offline";
import { useState } from "react";
import { Download, Mail, Share2 } from "lucide-react";
import { mobile, money } from "../../shared/model";
import { useWS } from "../ui";

export function Share({
  path,
  reference,
  total,
  seller,
  phone = "",
  email = "",
  saleId,
  bill,
  saved = 0,
  width,
}: {
  path: string;
  reference: string;
  total: number;
  seller: string;
  phone?: string;
  email?: string;
  width?: string;
  saleId?: string;
  bill?: { id: string; version: number };
  saved?: number;
}) {
  const { d, act, notice } = useWS();
  const [to, setTo] = useState(phone),
    [address, setAddress] = useState(email),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const number = mobile(to),
    valid = /^[1-9]\d{6,14}$/.test(number);
  const url =
    location.origin +
    "/api/public/" +
    path +
    "/pdf" +
    (width ? "?width=" + width : "");
  const title = seller + " · " + reference;
  const message = [
    "Thank you for choosing " + seller + "!",
    "Invoice #" + reference,
    "Amount " + money(total),
    "Savings " + money(saved),
    "Your invoice PDF is attached.",
  ].join("\n");
  const send = async (channel: "Email" | "WhatsApp") => {
    if (
      !confirm(
        "Send this PDF to " +
          (channel === "Email" ? address : number) +
          " via " +
          channel +
          "?",
      )
    )
      return;
    setBusy(true);
    setError("");
    try {
      if (bill)
        await api("/studio/deliver", {
          ...bill,
          kind: channel,
          to: channel === "Email" ? address : number,
        });
      else
        await act(channel === "Email" ? "emailReceipt" : "whatsappReceipt", {
          id: saleId,
          width,
          to: channel === "Email" ? address : number,
        });
      notice("PDF queued for " + channel);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="form mt noprint">
      <h2>Share invoice</h2>
      <div className="actions wrap">
        <a className="btn" href={url} download>
          <Download size={14} /> Download PDF
        </a>
        {typeof navigator.share === "function" && (
          <button
            className="btn"
            onClick={async () => {
              try {
                const response = await fetch(url);
                if (!response.ok) throw Error("PDF unavailable");
                const file = new File(
                  [await response.blob()],
                  reference + ".pdf",
                  { type: "application/pdf" },
                );
                if (!navigator.canShare?.({ files: [file] }))
                  throw Error("Use Download PDF to attach the file manually");
                await navigator.share({ title, text: message, files: [file] });
              } catch (e: any) {
                if (e.name !== "AbortError") setError(e.message);
              }
            }}
          >
            <Share2 size={14} /> Share PDF
          </button>
        )}
      </div>
      <label>
        WhatsApp mobile
        <input
          type="tel"
          value={to}
          placeholder="10 digits or +country code"
          onChange={(e) => setTo(e.target.value)}
        />
      </label>
      <button
        className="btn primary"
        disabled={!valid || busy || !d.integrations.WhatsApp}
        onClick={() => void send("WhatsApp")}
      >
        Send WhatsApp PDF
      </button>
      {!d.integrations.WhatsApp && (
        <small>
          Connect WhatsApp Business in provider settings or share the PDF using
          your device.
        </small>
      )}
      <label>
        Email receipt
        <input
          type="email"
          value={address}
          onChange={(e) => setAddress(e.target.value)}
        />
      </label>
      <button
        className="btn primary"
        disabled={!address || busy || !d.integrations.Email}
        onClick={() => void send("Email")}
      >
        Send PDF by email
      </button>
      <details>
        <summary>Preview email</summary>
        <div className="guest" style={{ overflowWrap: "anywhere" }}>
          <strong>{seller}</strong>
          <p style={{ whiteSpace: "pre-line" }}>{message}</p>
          {d.tenant.brand.invoice?.support && (
            <p>Customer care · {d.tenant.brand.invoice.support}</p>
          )}
          <small>Attachment · {reference}.pdf</small>
        </div>
      </details>
      {!d.integrations.Email && (
        <small>
          Connect Google Workspace or configure a mail provider to send
          attachments.
        </small>
      )}
      {error && <p className="error">{error}</p>}
    </section>
  );
}
