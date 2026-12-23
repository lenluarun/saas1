import { useEffect, useRef, useState } from "react";
import { ScanBarcode, Smartphone } from "lucide-react";
import { api } from "../offline";
import { Mark, useWS } from "../ui";
import { QR } from "./Receipts";
import type { Line } from "../../shared/model";

export function Phone() {
  const [token] = useState(() => location.hash.slice(1)),
    [message, setMessage] = useState(""),
    [error, setError] = useState(""),
    [active, setActive] = useState(false),
    [code, setCode] = useState(""),
    [busy, setBusy] = useState(false);
  const video = useRef<HTMLVideoElement>(null),
    lock = useRef(false);
  const send = async (value: string) => {
    if (lock.current || !value.trim()) return;
    lock.current = true;
    setBusy(true);
    setActive(false);
    setError("");
    setMessage("");
    try {
      const r = await api("/scan", {
        token,
        id: crypto.randomUUID(),
        code: value,
      });
      setMessage(r.name + " sent. Check the register cart.");
      setCode("");
      navigator.vibrate?.(70);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  useEffect(() => {
    if (!active) return;
    let done = false,
      stop: (() => void) | undefined;
    import("@zxing/browser")
      .then(async ({ BrowserMultiFormatReader }) => {
        if (done) return;
        if (!navigator.mediaDevices)
          throw Error("Camera requires HTTPS. You can still enter a code.");
        const reader =
          await new BrowserMultiFormatReader().decodeFromConstraints(
            { video: { facingMode: { ideal: "environment" } } },
            video.current!,
            (result) => {
              if (result && !done) {
                done = true;
                void send(result.getText());
              }
            },
          );
        stop = () => reader.stop();
        if (done) stop();
      })
      .catch((e) => {
        if (!done) {
          setError(e.message);
          setActive(false);
        }
      });
    return () => {
      done = true;
      stop?.();
    };
  }, [active]);
  return (
    <main className="login">
      <section className="card">
        <div className="wordmark">
          <Mark />
          Lenlu BM
        </div>
        <h1>Phone scanner</h1>
        {!token ? (
          <p>Open Pair phone at the register and scan its QR code.</p>
        ) : (
          <>
            <p className="muted">
              Send one product at a time to the paired cart. The camera pauses
              after each scan.
            </p>
            <video
              hidden={!active}
              style={{ width: "100%" }}
              ref={video}
              muted
              playsInline
            />
            <form
              className="form"
              onSubmit={(e) => {
                e.preventDefault();
                void send(code);
              }}
            >
              <button
                type="button"
                disabled={busy}
                className="btn primary"
                onClick={() => {
                  setActive(!active);
                  setError("");
                }}
              >
                <ScanBarcode size={18} />
                {active
                  ? "Stop camera"
                  : message
                    ? "Scan next item"
                    : "Start camera"}
              </button>
              <label>
                Barcode, SKU or product QR
                <input
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  required
                  autoComplete="off"
                />
              </label>
              <button className="btn" disabled={busy}>
                Send to register
              </button>
              {error && (
                <p className="error" role="alert">
                  {error}
                </p>
              )}
              <b role="status">{busy ? "Sending…" : message}</b>
            </form>
          </>
        )}
      </section>
    </main>
  );
}

export function usePairing(
  setLines: React.Dispatch<React.SetStateAction<Line[]>>,
) {
  const { d, notice } = useWS();
  const [token, setToken] = useState(""),
    [show, setShow] = useState(false),
    [busy, setBusy] = useState(false);
  const receive = useRef((entries: { id: string; product: string }[]) => {});
  receive.current = (entries) => {
    setLines((old) => {
      const lines = [...old];
      for (const entry of entries) {
        const p = d.products.find((p) => p.id === entry.product);
        if (!p) continue;
        const at = lines.findIndex((l) => l.product_id === p.id);
        const qty = (lines[at]?.qty || 0) + 1;
        if (qty > p.stock) continue;
        const line = { product_id: p.id, qty };
        if (at < 0) lines.push(line);
        else lines[at] = line;
      }
      return lines;
    });
    setShow(false);
    notice(
      "Phone · " +
        entries.length +
        " scan(s) received. Check quantities and available stock.",
    );
  };
  const ack = useRef<string[]>([]),
    request = useRef<Promise<void> | null>(null),
    closing = useRef(false);
  useEffect(() => {
    if (!token) return;
    let live = true,
      failed = false;
    const poll = () => {
      if (closing.current || request.current || !navigator.onLine) return;
      request.current = api("/register/poll", {
        token,
        ack: ack.current,
        stop: false,
      })
        .then((r) => {
          if (!live) return;
          failed = false;
          if (r.ended) {
            setToken("");
            notice("Phone pairing ended");
            return;
          }
          ack.current = r.pending.map((x: any) => x.id);
          if (r.pending.length) receive.current(r.pending);
        })
        .catch(() => {
          if (!failed) notice("Phone disconnected. Retrying…");
          failed = true;
        })
        .finally(() => {
          request.current = null;
        });
    };
    const timer = setInterval(poll, 1250);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [token]);
  async function disconnect() {
    if (!token) return true;
    if (closing.current) return false;
    closing.current = true;
    try {
      const running = request.current;
      await running;
      const r = await api("/register/poll", {
        token,
        ack: ack.current,
        stop: true,
      });
      if (!r.ended) {
        receive.current(r.pending);
        ack.current = r.pending.map((x: any) => x.id);
        return false;
      }
      setToken("");
      if (running) {
        notice("Phone disconnected. Review the cart before continuing.");
        return false;
      }
      return true;
    } catch {
      notice("Reconnect to finish phone scanning.");
      return false;
    } finally {
      closing.current = false;
    }
  }
  const url = location.origin + "/phone#" + token;
  const button = (
    <button
      className="btn"
      disabled={busy}
      onClick={async () => {
        if (token) {
          setShow(!show);
          return;
        }
        setBusy(true);
        try {
          const data = await api("/register/pair", {});
          ack.current = [];
          setToken(data.token);
          setShow(true);
        } catch (e) {
          notice((e as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <Smartphone size={16} />
      {token ? "Phone paired" : "Pair phone"}
    </button>
  );
  const panel = token && (
    <section className="card pad pairbox">
      {show && <QR value={url} size={176} />}
      <div>
        <h2>Phone scanner · 15 minutes</h2>
        {show && (
          <>
            <p>
              Scan with your phone’s camera. Anyone with this private link can
              send items to this cart until disconnected. Use HTTPS for camera
              access.
            </p>
            <button
              className="textbtn"
              onClick={() =>
                navigator.clipboard
                  .writeText(url)
                  .then(() => notice("Pairing link copied"))
                  .catch(() => notice("Scan the QR code instead"))
              }
            >
              Copy pairing link
            </button>
          </>
        )}
        <button className="btn" onClick={() => void disconnect()}>
          Disconnect phone
        </button>
      </div>
    </section>
  );
  return { button, panel, disconnect, paired: !!token };
}
