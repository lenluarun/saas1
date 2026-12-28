import React, {
  useEffect,
  useRef,
  useState,
  createContext,
  useContext,
} from "react";
import {
  X,
  Package,
  ArrowUpRight,
  Check,
  Store,
  ShoppingBag,
  Ticket,
  ArrowRight,
  LoaderCircle,
} from "lucide-react";
import type { Data, Page } from "../shared/model";
export const Workspace = createContext<{
  d: Data;
  go: (p: Page) => void;
  refresh: () => Promise<void>;
  act: (kind: string, input: any, requestId?: string) => Promise<any>;
  notice: (msg: string) => void;
  modal: (v: React.ReactNode) => void;
  close: () => void;
  inspect: (id: string) => void;
}>(null!);
export const useWS = () => useContext(Workspace);
export const initial = (s: string) =>
  s
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((x) => x[0])
    .join("")
    .toUpperCase();
export const dateLabel = (s: string) =>
  new Date(s).toLocaleDateString("en-US", { month: "short", day: "numeric" });
export const timeLabel = (s: string) =>
  new Date(s).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
  });
export const channelIcon = (s: string) =>
  s === "Retail POS" ? Store : s === "E-commerce" ? ShoppingBag : Ticket;
export const channelClass = (s: string) =>
  s === "Retail POS" ? "retail" : s === "E-commerce" ? "commerce" : "events";
export function Mark() {
  return (
    <svg
      viewBox="0 0 38 38"
      width="34"
      height="34"
      fill="none"
      aria-hidden="true"
    >
      <rect width="38" height="38" rx="10" fill="#e1673d" />
      <g fill="#fff">
        <path d="m8 13 13-5 9 4-13 5z" />
        <path d="m8 18 6 2.6 16-6v4.5l-16 6L8 22.4z" />
        <path d="m8 25 6 2.6 11-4.2v4.3l-11 4.2L8 29z" />
      </g>
    </svg>
  );
}
export function Loading() {
  return (
    <div className="loading">
      <Mark />
      <LoaderCircle className="spin" size={18} /> Loading workspace…
    </div>
  );
}
export function Modal({
  children,
  close,
}: {
  children: React.ReactNode;
  close: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement;
    const el = box.current?.querySelector<HTMLElement>(
      "input:not([type=checkbox]),select",
    );
    (el || box.current)?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      if (e.key === "Tab") {
        const items = Array.from(
          box.current?.querySelectorAll<HTMLElement>(
            'button:not(:disabled),input:not(:disabled),select,textarea,a[href],[tabindex="0"]',
          ) || [],
        );
        if (!items.length) return;
        const first = items[0],
          last = items.at(-1)!;
        if (
          e.shiftKey &&
          [first, box.current].includes(document.activeElement as any)
        ) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", key);
    const old = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", key);
      document.body.style.overflow = old;
      prev?.focus();
    };
  }, []);
  return (
    <div
      className="overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label="Workspace dialog"
        tabIndex={-1}
        ref={box}
      >
        <button
          className="icon close"
          aria-label="Close dialog"
          onClick={close}
        >
          <X size={17} />
        </button>
        {children}
      </div>
    </div>
  );
}
export function Head({
  title,
  sub,
  children,
  live,
}: {
  title: string;
  sub?: string;
  children?: React.ReactNode;
  live?: boolean;
}) {
  return (
    <div className="pagehead">
      <div>
        <div className="titleline">
          <h1>{title}</h1>
          {live && (
            <span className="live">
              <i />
              Live
            </span>
          )}
        </div>
        {sub && <p>{sub}</p>}
      </div>
      <div className="actions">{children}</div>
    </div>
  );
}
export function CardHead({
  title,
  sub,
  children,
}: {
  title: string;
  sub?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="cardhead">
      <div>
        <h2>{title}</h2>
        {sub && <p>{sub}</p>}
      </div>
      {children}
    </div>
  );
}
export function LinkButton({
  children,
  onClick,
}: {
  children: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <button className="textbtn" onClick={onClick}>
      {children}
      <ArrowRight size={14} />
    </button>
  );
}
export function Thumb({ p }: { p: { name: string; image: string } }) {
  return p.image ? (
    <img className="thumb" src={p.image} alt="" loading="lazy" />
  ) : (
    <span className="thumb fallback">
      <Package size={18} />
    </span>
  );
}
export type Field = {
  inputRef?: React.Ref<HTMLInputElement>;
  name: string;
  label: string;
  type?: string;
  value?: any;
  options?: (string | { value: string; label: string })[];
  required?: boolean;
  min?: number;
  step?: string;
  hint?: string;
};
export function Form({
  title,
  fields,
  submit,
  label = "Save changes",
  tools,
  sub,
}: {
  title: string;
  fields: Field[];
  tools?: React.ReactNode;
  submit: (data: any) => Promise<unknown>;
  label?: string;
  sub?: string;
}) {
  const { close, notice } = useWS();
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <>
      <h2>{title}</h2>
      {sub && <p className="muted">{sub}</p>}
      {tools}
      <form
        className="form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          const data = Object.fromEntries(new FormData(e.currentTarget));
          setBusy(true);
          setError("");
          try {
            await submit(data);
            close();
            notice("Changes saved");
          } catch (err) {
            setError((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {fields.map((f) => (
          <label key={f.name}>
            {f.label}
            {f.options ? (
              <select name={f.name} defaultValue={f.value}>
                {f.options.map((o) => (
                  <option
                    key={typeof o === "string" ? o : o.value}
                    value={typeof o === "string" ? o : o.value}
                  >
                    {typeof o === "string" ? o : o.label}
                  </option>
                ))}
              </select>
            ) : (
              <input
                ref={f.inputRef}
                name={f.name}
                type={f.type || "text"}
                defaultValue={f.value}
                required={f.required !== false}
                min={f.min}
                step={f.step}
              />
            )}{" "}
            {f.hint && <small>{f.hint}</small>}
          </label>
        ))}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <div className="formactions">
          <button className="btn" type="button" onClick={close}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy}>
            {busy ? "Saving…" : label}
          </button>
        </div>
      </form>
    </>
  );
}
export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="empty">{children}</div>;
}
export function Status({ s }: { s: string }) {
  return (
    <span
      className={
        "status " +
        (s === "Completed" || s === "Ready for dispatch"
          ? "green"
          : s === "Refunded"
            ? "neutral"
            : "amber")
      }
    >
      <i />
      {s}
    </span>
  );
}
export function csv(name: string, rows: any[][]) {
  const blob = new Blob(
    [
      rows
        .map((r) =>
          r
            .map((v) => {
              const raw = String(v ?? ""),
                s = /^\s*[=+@-]/.test(raw) ? "'" + raw : raw;
              return '"' + s.replaceAll('"', '""') + '"';
            })
            .join(","),
        )
        .join("\r\n"),
    ],
    { type: "text/csv;charset=utf-8" },
  );
  download(name, blob);
}
export function download(name: string, blob: Blob) {
  const u = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = u;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(u), 5000);
}
