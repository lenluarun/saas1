import { useEffect, useRef, useState } from "react";
import {
  Camera,
  CameraOff,
  CheckCircle2,
  Download,
  Flashlight,
  Focus,
  Maximize2,
  Package,
  ScanLine,
  TriangleAlert,
  Volume2,
  XCircle,
} from "lucide-react";
import { api, cachePasses, checkOffline } from "../offline";
import { Head, Thumb, useWS } from "../ui";
import { money, type Product } from "../../shared/model";
const beep = (status: string) => {
  try {
    const AC = window.AudioContext || (window as any).webkitAudioContext;
    const ctx = new AC(),
      o = ctx.createOscillator(),
      g = ctx.createGain();
    o.type = status === "valid" ? "sine" : "triangle";
    o.frequency.value =
      status === "valid" ? 820 : status === "duplicate" ? 470 : 180;
    g.gain.setValueAtTime(0.06, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.21);
    o.connect(g);
    g.connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + 0.22);
    o.onended = () => ctx.close();
    navigator.vibrate?.(status === "valid" ? 60 : [80, 50, 100]);
  } catch {}
};
export function Scanner() {
  const { d, act, notice, go } = useWS();
  const role = d.user.role;
  const modes = [
    ...(["owner", "manager", "gate"].includes(role) && d.tenant.features.events
      ? ["Event entry"]
      : []),
    ...(["owner", "manager", "packer"].includes(role) &&
    d.tenant.features.commerce
      ? ["Packing"]
      : []),
    ...(["owner", "manager", "cashier", "floor"].includes(role) &&
    d.tenant.features.retail
      ? ["Shelf check"]
      : []),
  ].filter(
    (m) => location.pathname !== "/ticket-scanner" || m === "Event entry",
  );
  const [mode, M] = useState(
      modes.includes(sessionStorage.getItem("scan.mode") || "")
        ? sessionStorage.getItem("scan.mode")!
        : modes[0],
    ),
    [event, V] = useState(
      sessionStorage.getItem("scan.event") &&
        d.events.some((e) => e.id === sessionStorage.getItem("scan.event"))
        ? sessionStorage.getItem("scan.event")!
        : d.events.find((e) => !e.deleted_at)?.id || d.events[0]?.id || "",
    ),
    [gate, G] = useState("Gate 1"),
    [order, O] = useState(""),
    [input, I] = useState(""),
    [active, A] = useState(false),
    [torch, T] = useState(false),
    [cap, Cap] = useState<any>({}),
    [zoom, Z] = useState(1),
    [cool, C] = useState(1.5),
    [result, R] = useState<any>(),
    [checking, Checking] = useState(false),
    [reading, Reading] = useState(false),
    [product, P] = useState<Product | null>(null),
    [price, Price] = useState(""),
    [full, F] = useState(
      matchMedia("(max-width:760px)").matches &&
        ["gate", "packer", "floor"].includes(role),
    ),
    [starting, Starting] = useState(false);
  const video = useRef<HTMLVideoElement>(null),
    track = useRef<MediaStreamTrack | null>(null),
    stop = useRef<() => void>(() => {}),
    last = useRef({ text: "", time: 0 }),
    busy = useRef(false),
    gen = useRef(0),
    pinch = useRef(0),
    scan = useRef<(v: string) => void>(() => {}),
    shell = useRef<HTMLDivElement>(null);
  function off() {
    gen.current++;
    stop.current();
    stop.current = () => {};
    track.current?.stop();
    track.current = null;
    A(false);
    Starting(false);
    T(false);
    Z(1);
    Cap({});
  }
  useEffect(() => {
    const background = () => {
      if (document.hidden) off();
    };
    document.addEventListener("visibilitychange", background);
    window.addEventListener("pagehide", off);
    return () => {
      document.removeEventListener("visibilitychange", background);
      window.removeEventListener("pagehide", off);
      gen.current++;
      stop.current();
      track.current?.stop();
    };
  }, []);
  function feedback(r: any) {
    R(r);
    if (r.status !== "review") beep(r.status);
    if (mode !== "Packing")
      requestAnimationFrame(() =>
        shell.current
          ?.querySelector(".scanresult")
          ?.scrollIntoView({ block: "nearest" }),
      );
  }
  scan.current = async (raw: string) => {
    const code = raw.trim().split("/pass/").pop() || "";
    if (
      !code ||
      (mode !== "Packing" && result) ||
      busy.current ||
      (last.current.text === code &&
        Date.now() - last.current.time < cool * 1000)
    )
      return;
    last.current = { text: code, time: Date.now() };
    busy.current = true;
    I("");
    try {
      if (mode === "Event entry") {
        Reading(true);
        if (!event) throw Error("Select an event");
        if (!gate.trim() || gate.trim().length > 250)
          throw Error("Enter a gate name");
        const r = navigator.onLine
          ? await api("/verify-ticket", { token: code, event_id: event })
          : await checkOffline(d, event, code, gate);
        feedback(
          r.status === "review" ? { ...r, code, event, gate: gate.trim() } : r,
        );
      } else if (mode === "Packing") {
        const match = d.orders.find((o) => o.tracking === code);
        if (match) {
          if (match.status === "Ready for dispatch")
            throw Error("Order already packed");
          O(code);
          feedback({
            status: "valid",
            title: match.reference,
            message: "Scan each item into the box.",
          });
        } else {
          if (!order) throw Error("Scan the shipping label first");
          const r = await act("pack", { tracking: order, code });
          feedback({
            status: "valid",
            title: r.done ? "Ready for dispatch" : "Item verified",
            message: r.order,
          });
          if (r.done) O("");
        }
      } else {
        const p = d.products.find(
          (p) =>
            p.barcode === code ||
            "item:" + p.barcode === code ||
            p.sku === code,
        );
        if (!p) throw Error("Unknown product");
        P(p);
        Price((p.price / 100).toFixed(2));
        feedback({
          status: "valid",
          title: p.name,
          message: p.stock + " " + p.unit + " in stock · " + money(p.price),
        });
      }
    } catch (e) {
      feedback({
        status: "invalid",
        title: "Scan unsuccessful",
        message: (e as Error).message,
      });
    } finally {
      Reading(false);
      busy.current = false;
    }
  };
  async function admit() {
    if (busy.current || result?.status !== "review") return;
    busy.current = true;
    Checking(true);
    try {
      const { code, gate, event } = result;
      const r = navigator.onLine
        ? await act("checkin", { token: code, gate, event_id: event })
        : await checkOffline(d, event, code, gate, true);
      feedback(r);
    } catch (e) {
      feedback({
        status: "invalid",
        title: "Admission unconfirmed",
        message: (e as Error).message + " · Verify again.",
      });
    } finally {
      Checking(false);
      busy.current = false;
    }
  }
  async function camera() {
    off();
    const generation = gen.current;
    Starting(true);
    try {
      if (!navigator.mediaDevices?.getUserMedia)
        throw Error("Camera requires HTTPS or localhost");
      const Reader =
        mode !== "Packing"
          ? (await import("../CodeReader")).CodeReader
          : (await import("@zxing/browser")).BrowserMultiFormatReader;
      if (gen.current !== generation) return;
      const reader = new Reader(undefined, {
        delayBetweenScanAttempts: 100,
        delayBetweenScanSuccess: 250,
      });
      const controls = await reader.decodeFromConstraints(
        {
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        },
        video.current!,
        (r) => {
          if (r && gen.current === generation) scan.current(r.getText());
        },
      );
      if (gen.current !== generation) {
        controls.stop();
        return;
      }
      stop.current = () => controls.stop();
      const t = (video.current?.srcObject as MediaStream)?.getVideoTracks()[0];
      if (!t || t.readyState === "ended")
        throw Error("Camera unavailable. Start it again or enter the code.");
      track.current = t;
      t.onended = () => {
        if (gen.current !== generation) return;
        off();
        notice("Camera disconnected. Start it again or enter the code.");
      };
      const caps: any = t?.getCapabilities?.() || {};
      Cap(caps);
      A(true);
      if (caps.focusMode?.includes("continuous"))
        await t
          .applyConstraints({ advanced: [{ focusMode: "continuous" }] } as any)
          .catch(() => {});
    } catch (e) {
      if (gen.current === generation) {
        off();
        notice(
          (e as Error).name === "NotAllowedError"
            ? "Allow camera access in browser settings, or enter a code manually."
            : (e as Error).message,
        );
      }
    } finally {
      if (gen.current === generation) Starting(false);
    }
  }
  async function setZoom(v: number) {
    if (!cap.zoom) return;
    const n = Math.min(cap.zoom.max, Math.max(cap.zoom.min, v));
    try {
      await track.current?.applyConstraints({ advanced: [{ zoom: n }] } as any);
      Z(n);
    } catch (e) {
      notice((e as Error).message);
    }
  }
  const Icon =
    result?.status === "valid"
      ? CheckCircle2
      : result?.status === "duplicate"
        ? TriangleAlert
        : XCircle;
  const title =
    result?.title ||
    (result?.status === "review" ? "Review ticket" : "") ||
    (result?.status === "valid"
      ? "VALID — " + result.tier
      : result?.status === "duplicate"
        ? "ALREADY SCANNED"
        : "INVALID / EXPIRED TICKET");
  const message =
    result?.message ||
    (result?.status === "review"
      ? [result.holder, result.tier, result.gate].filter(Boolean).join(" · ")
      : "") ||
    (result?.status === "valid"
      ? (result.holder ? result.holder + " · " : "") +
        "Admit " +
        result.admit +
        (result.offline ? " · Offline check-in" : "")
      : result?.status === "duplicate"
        ? "Checked in at " +
          new Date(result.time).toLocaleTimeString() +
          " · " +
          result.gate
        : "Entry denied");
  return (
    <div className={"scanner " + (full ? "fullscreen" : "")} ref={shell}>
      <Head
        title={
          location.pathname === "/ticket-scanner" ? "Ticket scanner" : "Scanner"
        }
        sub="Camera, USB and Bluetooth input."
      >
        <button className="btn" onClick={() => F(!full)}>
          <Maximize2 size={15} />
          {full ? "Exit full screen" : "Full screen"}
        </button>
      </Head>
      <div className="scanlayout">
        <section className="card pad form">
          <label>
            Scanning mode
            <select
              disabled={checking || reading}
              value={mode}
              onChange={(e) => {
                off();
                M(e.target.value);
                R(null);
                P(null);
                O("");
                sessionStorage.setItem("scan.mode", e.target.value);
              }}
            >
              {modes.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </label>
          {mode === "Event entry" && (
            <>
              <label>
                Event
                <select
                  disabled={checking || reading}
                  value={event}
                  onChange={(e) => {
                    V(e.target.value);
                    sessionStorage.setItem("scan.event", e.target.value);
                    R(null);
                  }}
                >
                  {d.events.map((ev) => (
                    <option key={ev.id} value={ev.id}>
                      {ev.name}
                      {ev.deleted_at ? " (sales closed)" : ""}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Gate
                <input
                  maxLength={250}
                  disabled={!!result || reading}
                  value={gate}
                  onChange={(e) => G(e.target.value)}
                />
              </label>
              <button
                className="btn"
                disabled={!event || !navigator.onLine}
                onClick={async () => {
                  try {
                    notice(
                      (await cachePasses(d, event)) +
                        " passes saved for offline entry",
                    );
                  } catch (e) {
                    notice((e as Error).message);
                  }
                }}
              >
                <Download size={15} />
                Sync offline pass list
              </button>
            </>
          )}
          {mode === "Packing" && (
            <p>
              {order
                ? "Packing " + order
                : "Scan a shipping label, then each item."}
            </p>
          )}
          <label>
            Scan cooldown
            <select value={cool} onChange={(e) => C(+e.target.value)}>
              {[0.5, 1, 1.5, 2, 3].map((n) => (
                <option key={n} value={n}>
                  {n} seconds
                </option>
              ))}
            </select>
          </label>
          <form
            className="form"
            onSubmit={(e) => {
              e.preventDefault();
              scan.current(input);
            }}
          >
            <label>
              Scanner or manual input
              <input
                disabled={mode === "Event entry" && !!result}
                autoFocus
                value={input}
                placeholder="Scan or enter code"
                onChange={(e) => I(e.target.value)}
              />
            </label>
            <button
              className="btn primary"
              disabled={!input.trim() || (mode === "Event entry" && !!result)}
            >
              <ScanLine size={16} />
              Verify code
            </button>
          </form>
        </section>
        <section>
          <div
            className="viewfinder"
            onTouchStart={(e) => {
              if (e.touches.length === 2)
                pinch.current = Math.hypot(
                  e.touches[0].clientX - e.touches[1].clientX,
                  e.touches[0].clientY - e.touches[1].clientY,
                );
            }}
            onTouchMove={(e) => {
              if (e.touches.length === 2 && pinch.current && cap.zoom) {
                const dist = Math.hypot(
                  e.touches[0].clientX - e.touches[1].clientX,
                  e.touches[0].clientY - e.touches[1].clientY,
                );
                setZoom((zoom * dist) / pinch.current);
                pinch.current = dist;
              }
            }}
          >
            <video ref={video} muted playsInline />
            <div className="scanframe" />
            {!active && (
              <div className="cameraoff">
                <Camera size={28} />
                <p>Position a code inside the frame</p>
              </div>
            )}
            <div className="camtools">
              <button
                className="btn"
                disabled={starting}
                onClick={active ? off : camera}
              >
                {active ? <CameraOff size={15} /> : <Camera size={15} />}{" "}
                {active
                  ? "Stop camera"
                  : starting
                    ? "Starting…"
                    : "Start camera"}
              </button>
              {cap.torch && (
                <button
                  className="btn"
                  aria-label="Toggle torch"
                  onClick={async () => {
                    try {
                      await track.current?.applyConstraints({
                        advanced: [{ torch: !torch }],
                      } as any);
                      T(!torch);
                    } catch (e) {
                      notice((e as Error).message);
                    }
                  }}
                >
                  <Flashlight size={16} />
                </button>
              )}
              {cap.focusMode?.includes("single-shot") && (
                <button
                  className="btn"
                  aria-label="Lock focus"
                  onClick={() =>
                    track.current
                      ?.applyConstraints({
                        advanced: [{ focusMode: "single-shot" }],
                      } as any)
                      .catch((e) => notice(e.message))
                  }
                >
                  <Focus size={16} />
                </button>
              )}
            </div>
          </div>
          {result && (
            <div
              className={
                "scanresult " +
                result.status +
                (mode === "Shelf check" ? " shelf-result" : "")
              }
              role="status"
            >
              {result.status === "review" ? <ScanLine /> : <Icon />}
              <div>
                <h2>{title}</h2>
                {result.number && <strong>{result.number}</strong>}
                <p>{message}</p>
                {result.status === "review" && (
                  <>
                    <p>{d.events.find((e) => e.id === result.event)?.name}</p>
                    {result.offline && (
                      <p>Offline · Custom answers are available online only.</p>
                    )}
                    <dl>
                      {result.answers?.map(
                        (a: { label: string; value: string }) => (
                          <div key={a.label}>
                            <dt>{a.label}</dt>
                            <dd>{a.value || "—"}</dd>
                          </div>
                        ),
                      )}
                    </dl>
                    <button className="btn" disabled={checking} onClick={admit}>
                      {checking
                        ? "Checking in…"
                        : "Confirm entry · Admit " + result.admit}
                    </button>
                  </>
                )}
              </div>
              <button
                className="btn"
                disabled={checking}
                onClick={() => {
                  R(null);
                  if (mode === "Shelf check") P(null);
                  I("");
                  last.current.time = Date.now();
                  requestAnimationFrame(() =>
                    shell.current
                      ?.querySelector<HTMLInputElement>(
                        "input[placeholder='Scan or enter code']",
                      )
                      ?.focus(),
                  );
                }}
              >
                {result.status === "review" ? "Cancel" : "Next scan"}
              </button>
            </div>
          )}
          {product && mode === "Shelf check" && (
            <div className="card pad mt">
              <div className="idcell">
                <Thumb p={product} />
                <b>{product.name}</b>
              </div>
              <div className="actions wrap mt">
                {role !== "cashier" && (
                  <>
                    <input
                      aria-label="Shelf price"
                      type="number"
                      min="0"
                      step=".01"
                      value={price}
                      onChange={(e) => Price(e.target.value)}
                    />
                    <button
                      className="btn"
                      onClick={async () => {
                        try {
                          await act("product", {
                            ...product,
                            previous_stock: product.stock,
                            regular: Math.max(
                              product.regular ?? product.price,
                              Math.round(Number(price) * 100),
                            ),
                            price: Math.round(Number(price) * 100),
                          });
                          notice("Shelf price updated");
                        } catch (e) {
                          notice((e as Error).message);
                        }
                      }}
                    >
                      Update price
                    </button>
                  </>
                )}
                <button
                  className="btn primary"
                  onClick={() => {
                    const key = "cart/" + d.tenant.id + "/" + d.user.id,
                      cart = JSON.parse(sessionStorage.getItem(key) || "[]"),
                      l = cart.find((i: any) => i.product_id === product.id);
                    if ((l?.qty || 0) + 1 > product.stock)
                      return notice("Insufficient stock");
                    if (l) l.qty++;
                    else cart.push({ product_id: product.id, qty: 1 });
                    sessionStorage.setItem(key, JSON.stringify(cart));
                    go("Point of sale");
                  }}
                >
                  Add to checkout
                </button>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
