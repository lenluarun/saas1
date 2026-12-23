import { invoiceMessage, type InvoiceSummary } from "../invoiceMessage";
import { confirmPdf, recipient } from "./direct";
import { api } from "../offline";
import { useState } from "react";
import { Download, Mail, MessageCircle, Share2 } from "lucide-react";
import { mobile, money } from "../../shared/model";
import { useWS } from "../ui";

export function Share({
  path,
  reference,
  invoice,
  status,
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
  invoice: InvoiceSummary;
  status: string;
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
    [busy, setBusy] = useState(false),
    [link, setLink] = useState(false);
  const number = mobile(to.trim()),
    valid = /^\+?[0-9 ()-]+$/.test(to.trim()) && /^[1-9]\d{6,14}$/.test(number),
    validEmail = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(address.trim());
  const url =
    location.origin +
    "/api/public/" +
    path +
    "/pdf" +
    (width ? "?width=" + width : "");
  const total = invoice.total;
  const title = (seller + " · " + reference).replace(/[\r\n]/g, " ");
  const message = [
    "Thank you for choosing " + seller + "!",
    "Invoice #" + reference,
    "Amount " + money(total),
    "Savings " + money(saved),
    "Your invoice PDF is attached.",
  ].join("\n");
  const { full, compact } = invoiceMessage(
    seller,
    reference,
    status,
    invoice,
    link ? url : "",
  );
  const draft = encodeURIComponent(compact);
  const whatsapp = "https://wa.me/" + number + "?text=" + draft;
  const emailUrl =
    "mailto:" +
    encodeURIComponent(address.trim()).replace("%40", "@") +
    "?subject=" +
    encodeURIComponent(title) +
    "&body=" +
    draft;
  const shareFile = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(url, { cache: "no-store" });
      if (
        !response.ok ||
        !response.headers.get("content-type")?.includes("application/pdf")
      )
        throw Error("PDF unavailable. Reopen the invoice and try again.");
      const file = new File([await response.blob()], reference + ".pdf", {
        type: "application/pdf",
      });
      const data = {
        title,
        text: invoiceMessage(seller, reference, status, invoice).full,
        files: [file],
      };
      if (!navigator.canShare?.(data))
        throw Error(
          "This browser cannot share a PDF file. Download it and attach it in your app.",
        );
      await navigator.share(data);
    } catch (e: any) {
      if (e.name !== "AbortError")
        setError(
          e.name === "NotAllowedError"
            ? "File sharing was blocked. Download the PDF and attach it in your app."
            : e.message,
        );
    } finally {
      setBusy(false);
    }
  };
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
      <small>
        Open a prepared message, check the items and recipient, then tap Send in
        your app.
      </small>
      <label>
        WhatsApp mobile
        <input
          type="tel"
          value={to}
          placeholder="10 digits or +country code"
          onChange={(e) => setTo(e.target.value)}
        />
      </label>
      {valid || !to.trim() ? (
        <a
          className="btn primary"
          rel="noreferrer"
          target="_blank"
          href={whatsapp}
        >
          <MessageCircle size={15} />
          Open WhatsApp
        </a>
      ) : (
        <small role="alert">
          Enter a valid number or clear it to choose a chat.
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
      {validEmail || !address.trim() ? (
        <a className="btn primary" href={emailUrl}>
          <Mail size={15} />
          Open email app
        </a>
      ) : (
        <small role="alert">
          Enter one email address or clear it to choose a recipient.
        </small>
      )}
      <label className="check">
        <input
          type="checkbox"
          checked={link}
          onChange={(e) => setLink(e.target.checked)}
        />
        Include a private PDF link in the message
      </label>
      {link && (
        <small>
          Anyone with the link can open this invoice. Share only with the
          intended customer.
        </small>
      )}
      {compact !== full && (
        <small role="status">
          This invoice is long. App links include the first items and totals.
          Copy the full text or share the PDF for every item.
        </small>
      )}
      <details>
        <summary>Preview message</summary>
        <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
          {compact}
        </p>
        {compact !== full && (
          <label>
            All items for manual copying
            <textarea
              rows={8}
              readOnly
              value={full}
              onFocus={(e) => e.target.select()}
            />
          </label>
        )}
      </details>
      <div className="actions wrap">
        <a className="btn" href={url} download>
          <Download size={14} /> Download PDF
        </a>
        {typeof navigator.share === "function" && (
          <button className="btn" disabled={busy} onClick={shareFile}>
            <Share2 size={14} /> Share PDF and text
          </button>
        )}
        <button
          className="btn"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(full);
              notice("Invoice text copied");
            } catch {
              setError(
                "Clipboard unavailable. Select the text in the preview.",
              );
            }
          }}
        >
          Copy full text
        </button>
      </div>
      <small>
        For an attachment, share the PDF to WhatsApp, WhatsApp Business or email
        using your device, or download it first.
      </small>
      <h3>Send PDF through connected providers</h3>
      <small>
        Lenlu attaches the file automatically. Check Settings → PDF delivery for
        status.
      </small>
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
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
