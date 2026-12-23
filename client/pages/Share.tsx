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
}: {
  path: string;
  reference: string;
  total: number;
  seller: string;
  phone?: string;
  email?: string;
  saleId?: string;
}) {
  const { d, act, notice } = useWS();
  const [to, setTo] = useState(phone),
    [address, setAddress] = useState(email),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const number = mobile(to),
    valid = /^[1-9]\d{6,14}$/.test(number);
  const url = location.origin + "/api/public/" + path + "/pdf";
  const title = seller + " · " + reference;
  const message =
    "Thank you for choosing " +
    seller +
    "! Your " +
    (saleId ? "receipt" : "invoice") +
    " " +
    reference +
    " totals " +
    money(total) +
    ". Download your PDF: " +
    url;
  const send = async (channel: "Email" | "WhatsApp") => {
    setBusy(true);
    setError("");
    try {
      await act(channel === "Email" ? "emailReceipt" : "whatsappReceipt", {
        id: saleId,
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
      <div className="actions wrap">
        <button
          className="btn"
          disabled={!valid}
          onClick={() =>
            window.open(
              "https://wa.me/" +
                number +
                "?text=" +
                encodeURIComponent(message),
              "_blank",
              "noopener,noreferrer",
            )
          }
        >
          WhatsApp PDF link
        </button>
        {saleId && d.integrations.WhatsApp && (
          <button
            className="btn primary"
            disabled={!valid || busy}
            onClick={() => void send("WhatsApp")}
          >
            Send WhatsApp PDF
          </button>
        )}
      </div>
      <label>
        Email receipt
        <input
          type="email"
          value={address}
          onChange={(e) => setAddress(e.target.value)}
        />
      </label>
      <div className="actions wrap">
        <a
          className="btn"
          href={
            "mailto:" +
            encodeURIComponent(address) +
            "?subject=" +
            encodeURIComponent(title) +
            "&body=" +
            encodeURIComponent(message)
          }
        >
          <Mail size={14} /> Email PDF link
        </a>
        {saleId && d.integrations.Email && (
          <button
            className="btn primary"
            disabled={!address || busy}
            onClick={() => void send("Email")}
          >
            Send PDF by email
          </button>
        )}
      </div>
      <small>
        Anyone with the link can view this invoice. Check the recipient before
        sending.
      </small>
      {error && <p className="error">{error}</p>}
    </section>
  );
}
