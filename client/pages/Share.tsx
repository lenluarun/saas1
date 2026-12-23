import { confirmPdf, recipient } from "./direct";
import { api } from "../offline";
import { useState } from "react";
import { Download, Mail, MessageCircle, Share2 } from "lucide-react";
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
  const number = mobile(to.trim()),
    valid = /^\+?[0-9 ()-]+$/.test(to.trim()) && /^[1-9]\d{6,14}$/.test(number),
    validEmail = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(address.trim());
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
  const draft = encodeURIComponent(message.split("\n").slice(0, -1).join("\n"));
  const whatsapp = /Android/i.test(navigator.userAgent)
    ? "intent://send?phone=" +
      number +
      "&text=" +
      draft +
      "#Intent;scheme=whatsapp;package=com.whatsapp.w4b;end"
    : "https://wa.me/" + number + "?text=" + draft;
  const send = async (channel: "Email" | "WhatsApp") => {
    if (busy) return;
    setError("");
    try {
      const destination = recipient(
        channel,
        channel === "Email" ? address : to,
      );
      if (!confirmPdf("invoice " + reference, channel, destination)) return;
      setBusy(true);
      if (bill)
        await api("/studio/deliver", {
          ...bill,
          kind: channel,
          to: channel === "Email" ? destination : number,
        });
      else
        await act(channel === "Email" ? "emailReceipt" : "whatsappReceipt", {
          id: saleId,
          width,
          to: channel === "Email" ? destination : number,
        });
      notice("PDF queued for " + channel + ". Check PDF delivery for status.");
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
      <h3>Send PDF directly</h3>
      <small>
        Lenlu attaches the PDF through your connected sender. Check delivery
        status in Settings → PDF delivery.
      </small>
      <label>
        WhatsApp Business mobile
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
        <MessageCircle size={15} /> Send WhatsApp PDF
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
        disabled={!validEmail || busy || !d.integrations.Email}
        onClick={() => void send("Email")}
      >
        <Mail size={15} /> Send PDF by email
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
      <details>
        <summary>Use my WhatsApp Business or email app</summary>
        <p>
          Download the PDF first. These drafts include the invoice summary only.
          Attach the file and send in your app. Choose WhatsApp Business if
          prompted.
        </p>
        <div className="actions wrap">
          {valid ? (
            <a className="btn" rel="noreferrer" target="_blank" href={whatsapp}>
              Open WhatsApp Business
            </a>
          ) : (
            <small>Enter a mobile number above.</small>
          )}
          {validEmail ? (
            <a
              className="btn"
              href={
                "mailto:" +
                encodeURIComponent(address.trim()) +
                "?subject=" +
                encodeURIComponent(title.replace(/[\r\n]/g, " ")) +
                "&body=" +
                draft
              }
            >
              Open email app
            </a>
          ) : (
            <small>Enter an email address above.</small>
          )}
        </div>
      </details>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
