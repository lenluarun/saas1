import { useEffect, useState } from "react";
import { api } from "../offline";
import { TicketFields } from "../TicketForm";
import "./platform.css";

const imageTypes = "image/jpeg,image/png,image/webp";
async function upload(file: File, max: number) {
  if (file.size > max) throw Error("The selected file is too large.");
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(Error("File could not be read"));
    reader.readAsDataURL(file);
  });
}
const price = (p: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(
    p / 100,
  );
function local(date: string) {
  const d = new Date(date);
  return new Date(+d - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 19);
}
type Tier = {
  name: string;
  price: number;
  capacity: number;
  group: number;
  sold?: number;
  held?: number;
  available?: number;
};
export type Listing = {
  id: string;
  name: string;
  venue: string;
  starts_at: string;
  ends_at: string;
  cover: string;
  slug: string;
  banner: string;
  published: boolean;
  tiers: Tier[];
  category: string;
  description: string;
  deleted_at?: string;
  questions?: any[];
};
export function ListingEditor({
  r,
  done,
  base = "/studio",
}: {
  r?: Listing;
  done: () => Promise<void>;
  base?: string;
}) {
  const [err, E] = useState(""),
    [busy, B] = useState(false);
  const [requestId] = useState(() => crypto.randomUUID());
  const [tiers, setTiers] = useState(
    r?.tiers || [{ name: "", price: 0, capacity: 1, group: 1 }],
  );
  const [poster, P] = useState(r?.cover || "hall"),
    [banner, H] = useState(r?.banner || "");
  return (
    <form
      className="form control-panel"
      onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        B(true);
        E("");
        try {
          const details = {
            name: f.get("name"),
            venue: f.get("venue"),
            starts_at:
              r &&
              local(r.starts_at).slice(0, 16) ===
                String(f.get("start")).slice(0, 16)
                ? r.starts_at
                : new Date(String(f.get("start"))).toISOString(),
            ends_at:
              r &&
              local(r.ends_at).slice(0, 16) ===
                String(f.get("end")).slice(0, 16)
                ? r.ends_at
                : new Date(String(f.get("end"))).toISOString(),
            tiers: tiers.map((t, i) => ({
              name: f.get("tier" + i),
              price: Math.round(Number(f.get("price" + i)) * 100),
              capacity: Number(f.get("capacity" + i)),
              group: Number(f.get("group" + i)),
            })),
          };
          if (r)
            await api(base + "/listings", {
              id: r.id,
              category: f.get("category"),
              description: f.get("description"),
              cover: poster,
              banner,
              slug: f.get("slug") || undefined,
              published: f.has("published"),
              details,
            });
          else
            await api(base + "/manage", {
              kind: "event",
              input: details,
              requestId,
            });
          await done();
        } catch (e: any) {
          E(e.message);
        } finally {
          B(false);
        }
      }}
    >
      <h2>{r?.name || "New private event"}</h2>
      <div className="control-pair">
        <label>
          Event name
          <input required maxLength={160} name="name" defaultValue={r?.name} />
        </label>
        <label>
          Venue
          <input
            required
            maxLength={160}
            name="venue"
            defaultValue={r?.venue}
          />
        </label>
        <label>
          Start
          <input
            type="datetime-local"
            step="1"
            name="start"
            required
            defaultValue={r ? local(r.starts_at) : ""}
          />
        </label>
        <label>
          End
          <input
            type="datetime-local"
            step="1"
            name="end"
            required
            defaultValue={r ? local(r.ends_at) : ""}
          />
        </label>
      </div>
      {r && (
        <>
          <label>
            Short address · /e/
            <input
              name="slug"
              minLength={3}
              maxLength={60}
              placeholder={r.slug}
              defaultValue={r.slug?.includes("--") ? "" : r.slug}
            />
          </label>
          <small>
            Leave blank to keep the current link. Use lowercase letters, digits
            and single hyphens.
          </small>
          <label>
            Category
            <input
              required
              name="category"
              defaultValue={r.category || "Events"}
            />
          </label>
          <label>
            Event description
            <textarea
              name="description"
              maxLength={2400}
              defaultValue={r.description || ""}
            />
          </label>
          {(
            [
              ["Event poster", poster, P],
              ["Wide banner", banner, H],
            ] as const
          ).map(([label, value, set]) => (
            <label key={label}>
              {label} · PNG, JPEG or WebP up to 650 KB
              <input
                type="file"
                accept={imageTypes}
                onChange={async (e) => {
                  const f = e.currentTarget.files?.[0];
                  if (!f) return;
                  B(true);
                  try {
                    set(await upload(f, 650000));
                    E("");
                  } catch (err: any) {
                    E(err.message);
                  } finally {
                    B(false);
                  }
                }}
              />
              {value && /^(data:|https:|\/media)/.test(value) && (
                <>
                  <img src={value} width="170" alt={label + " preview"} />
                  <button
                    type="button"
                    className="btn"
                    onClick={() => set(label === "Event poster" ? "hall" : "")}
                  >
                    Remove image
                  </button>
                </>
              )}
            </label>
          ))}
        </>
      )}
      <h3>Pass types</h3>
      {tiers.map((t, i) => (
        <fieldset className="control-item" key={i + "-" + t.name}>
          <div className="control-pair">
            <label>
              Pass name
              <input name={"tier" + i} required defaultValue={t.name} />
            </label>
            <label>
              Price (₹)
              <input
                type="number"
                min="0"
                step=".01"
                required
                name={"price" + i}
                defaultValue={t.price / 100}
              />
            </label>
            <label>
              Capacity in people
              <input
                type="number"
                min={Math.max(1, (t.sold || 0) + (t.held || 0))}
                required
                name={"capacity" + i}
                defaultValue={t.capacity}
              />
            </label>
            <label>
              People per pass
              <input
                type="number"
                min="1"
                max="1000"
                required
                name={"group" + i}
                defaultValue={t.group}
              />
            </label>
          </div>
          <small>
            {t.sold || 0} issued · {t.held || 0} held ·{" "}
            {t.available ?? Math.floor(t.capacity / t.group)} passes available
          </small>
          {tiers.length > 1 && !t.sold && !t.held && (
            <button
              type="button"
              className="btn"
              onClick={() => setTiers(tiers.filter((_, n) => i !== n))}
            >
              Remove type
            </button>
          )}
        </fieldset>
      ))}
      {tiers.length < 30 && (
        <button
          type="button"
          className="btn"
          onClick={() =>
            setTiers([...tiers, { name: "", price: 0, capacity: 1, group: 1 }])
          }
        >
          Add pass type
        </button>
      )}
      {r && (
        <label className="check">
          <input
            name="published"
            type="checkbox"
            defaultChecked={r.published}
          />
          Publish on the booking website
        </label>
      )}
      {err && (
        <p className="error" role="alert">
          {err}
        </p>
      )}
      <button className="gold btn primary" disabled={busy}>
        {r ? "Save listing" : "Create private event"}
      </button>
    </form>
  );
}

export function Agreements({
  base = "/agreements",
  platform = false,
}: {
  base?: string;
  platform?: boolean;
}) {
  const [rows, R] = useState<any[]>([]),
    [selected, S] = useState<any>(),
    [error, E] = useState(""),
    [busy, B] = useState(false);
  const load = () =>
    api(base)
      .then(R)
      .catch((e) => E(e.message));
  useEffect(() => {
    void load();
  }, [base]);
  const side = platform ? "platform" : "organizer";
  async function action(action: string, fields: any = {}) {
    E("");
    B(true);
    try {
      await api(base, {
        id: selected.id,
        version: selected.version,
        action,
        ...fields,
      });
      S(undefined);
      await load();
    } catch (err: any) {
      E(err.message);
    } finally {
      B(false);
    }
  }
  return (
    <section className="card bm-box control-panel">
      <div className="control-line">
        <h3>Agreements</h3>
        <button
          className="btn"
          onClick={() => S({ version: 0, state: "draft", author: side })}
        >
          New agreement
        </button>
      </div>
      {rows.length === 0 && <p>No agreements yet.</p>}
      {rows.map((r) => (
        <div key={r.id} className="control-line">
          <div>
            <b>{r.title}</b>
            <small>
              {r.author} · {r.state} · v{r.version}
            </small>
          </div>
          <button
            className="btn"
            onClick={() =>
              api(base + "/" + r.id)
                .then(S)
                .catch((e) => E(e.message))
            }
          >
            View
          </button>
        </div>
      ))}
      {selected && (
        <div className="control-item" key={selected.id || "add"}>
          <div className="control-line">
            <strong>{selected.title || "Private draft"}</strong>
            <button className="btn" onClick={() => S(undefined)}>
              Close
            </button>
          </div>
          {selected.hasPdf && (
            <a href={"/api" + base + "/" + selected.id + "?pdf=1"} download>
              Download private PDF
            </a>
          )}
          {selected.state === "draft" ? (
            <form
              className="form"
              onSubmit={async (e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget),
                  file = f.get("pdf") as File;
                try {
                  await action("save", {
                    title: f.get("title"),
                    text: f.get("text"),
                    pdf: file.size
                      ? (await upload(file, 1048576)).split(",")[1]
                      : f.has("remove")
                        ? null
                        : undefined,
                  });
                } catch (err: any) {
                  E(err.message);
                }
              }}
            >
              <label>
                Title
                <input
                  name="title"
                  required
                  maxLength={160}
                  defaultValue={selected.title}
                />
              </label>
              <label>
                Terms
                <textarea
                  name="text"
                  rows={6}
                  maxLength={30000}
                  defaultValue={selected.text}
                />
              </label>
              <label>
                PDF (up to 1 MB)
                <input type="file" accept="application/pdf" name="pdf" />
              </label>
              {selected.hasPdf && (
                <label>
                  <input type="checkbox" name="remove" /> Remove attachment
                </label>
              )}
              <button disabled={busy} className="btn primary gold">
                Save draft
              </button>
              {selected.id && (
                <div className="control-line">
                  <button
                    className="btn"
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      confirm(
                        "Share the last saved version? Shared terms are locked.",
                      ) && action("share")
                    }
                  >
                    Share saved version
                  </button>
                  <button
                    className="btn"
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      confirm("Delete this draft?") && action("delete")
                    }
                  >
                    Delete draft
                  </button>
                </div>
              )}
            </form>
          ) : (
            <>
              <p style={{ whiteSpace: "pre-wrap" }}>{selected.text}</p>
              {selected.accepted_at && (
                <small>
                  Accepted {new Date(selected.accepted_at).toLocaleString()}
                </small>
              )}
              {selected.author !== side && selected.state === "shared" && (
                <button
                  disabled={busy}
                  className="btn primary gold"
                  onClick={() =>
                    confirm("Accept these terms and any attached PDF?") &&
                    action("accept")
                  }
                >
                  Accept agreement
                </button>
              )}
              {selected.state !== "archived" &&
                (platform || selected.author === side) && (
                  <button
                    disabled={busy}
                    className="btn"
                    onClick={() =>
                      confirm("Archive this agreement?") && action("archive")
                    }
                  >
                    Archive
                  </button>
                )}
            </>
          )}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

export function UpiSettings({
  base,
  settings,
  done,
}: {
  base: string;
  settings?: { vpa: string; enabled: boolean };
  done: () => Promise<void>;
}) {
  const [message, M] = useState("");
  return (
    <details className="card bm-box control-panel">
      <summary>Organizer UPI payments</summary>
      <form
        className="form"
        onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget),
            form = e.currentTarget;
          try {
            await api(base + "/upi", {
              enabled: f.has("enabled"),
              vpa: f.get("vpa"),
              password: f.get("password"),
            });
            (form.elements.namedItem("password") as HTMLInputElement).value =
              "";
            await done();
            M("Payment settings saved.");
          } catch (err: any) {
            M(err.message);
          }
        }}
      >
        <p>
          Direct payments go to this UPI ID. Check each deposit in your bank
          before issuing tickets. Existing holds keep their original payee.
        </p>
        <label>
          UPI ID
          <input
            name="vpa"
            defaultValue={settings?.vpa}
            placeholder="name@bank"
          />
        </label>
        <label className="check">
          <input
            name="enabled"
            type="checkbox"
            defaultChecked={settings?.enabled}
          />
          Offer direct UPI at checkout
        </label>
        <label>
          Confirm your password
          <input
            name="password"
            required
            type="password"
            autoComplete="current-password"
          />
        </label>
        <button className="btn primary gold">Save UPI settings</button>
        <p role="status">{message}</p>
      </form>
    </details>
  );
}

export function Review({
  row: r,
  base,
  done,
}: {
  row: any;
  base: string;
  done: () => Promise<void>;
}) {
  const [error, E] = useState(""),
    [busy, B] = useState(false);
  async function review(decision: string, amount?: number, note?: string) {
    B(true);
    E("");
    try {
      await api(base + "/review", {
        id: r.id,
        decision,
        amount,
        note,
        reference: r.upi_ref,
      });
      await done();
    } catch (err: any) {
      E(err.message);
    } finally {
      B(false);
    }
  }
  if (r.state !== "reserved")
    return (
      <small>
        {r.upi_ref || r.checkout_id} {r.review_note}
      </small>
    );
  return (
    <div className="control-panel">
      {r.provider === "stripe" ? (
        <button className="btn" disabled={busy} onClick={() => review("check")}>
          Check Stripe
        </button>
      ) : r.upi_ref ? (
        <details>
          <summary>Verify {r.upi_ref}</summary>
          <p>
            Check reference {r.upi_ref} in the bank account for {r.upi_payee}.
            Expected {price(r.total)}.
          </p>
          <form
            className="form"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              if (confirm("Confirm this exact credit and issue passes?"))
                void review(
                  "approve",
                  Math.round(Number(f.get("amount")) * 100),
                );
            }}
          >
            <label>
              Credited amount (₹)
              <input
                name="amount"
                type="number"
                min=".01"
                step=".01"
                required
              />
            </label>
            <button className="btn primary gold" disabled={busy}>
              Confirm bank credit
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => {
                const reason = prompt(
                  "Reason for rejecting this payment, visible to the buyer",
                );
                if (reason) void review("reject", undefined, reason);
              }}
            >
              Reject reference
            </button>
          </form>
        </details>
      ) : (
        <small>Hold ends {new Date(r.expires_at).toLocaleString()}</small>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

function PassManager({
  base,
  event,
  done,
}: {
  base: string;
  event: Listing;
  done: () => Promise<void>;
}) {
  const [passes, P] = useState<any[]>([]),
    [page, N] = useState(1),
    [holder, H] = useState(""),
    [answers, A] = useState<string[]>([]),
    [error, E] = useState(""),
    [busy, B] = useState(false),
    [token, T] = useState(""),
    [key, K] = useState(() => crypto.randomUUID());
  async function load() {
    P(
      await api(
        base + "/passes/" + encodeURIComponent(event.id) + "?page=" + page,
      ),
    );
  }
  useEffect(() => {
    load().catch((e) => E(e.message));
  }, [page]);
  async function run(path: string, data: any) {
    B(true);
    E("");
    try {
      const result = await api(base + path, data);
      if (result.token) {
        T(result.token);
        K(crypto.randomUUID());
        H("");
        A([]);
      }
      await load();
      await done();
    } catch (err: any) {
      E(err.message);
    } finally {
      B(false);
    }
  }
  return (
    <div className="control-item">
      {!event.deleted_at && (
        <form
          className="form"
          onSubmit={(e) => {
            e.preventDefault();
            void run("/manage", {
              kind: "issue",
              requestId: key,
              input: {
                event_id: event.id,
                tier: new FormData(e.currentTarget).get("tier"),
                holder,
                answers,
              },
            });
          }}
        >
          <label>
            Pass type
            <select name="tier">
              {event.tiers.map((t) => (
                <option key={t.name}>{t.name}</option>
              ))}
            </select>
          </label>
          <label>
            Ticket holder
            <input
              value={holder}
              onChange={(e) => H(e.target.value)}
              required
            />
          </label>
          <TicketFields
            fields={event.questions}
            values={answers}
            onChange={A}
          />
          <button className="btn" disabled={busy}>
            Issue complimentary pass
          </button>
          {token && (
            <a href={"/pass/" + token} target="_blank" rel="noreferrer">
              Open issued pass ↗
            </a>
          )}
        </form>
      )}
      {passes.map((p) => (
        <div className="control-line" key={p.id}>
          <span>
            {p.holder} · {p.tier} ·{" "}
            {p.voided_at ? "Withdrawn" : p.used_at ? "Admitted" : "Valid"}
          </span>
          {!p.voided_at && !p.used_at && (
            <>
              <button
                className="btn"
                disabled={busy}
                onClick={() => {
                  const name = prompt("Correct holder name", p.holder);
                  if (name) void run("/pass", { id: p.id, holder: name });
                }}
              >
                Edit holder
              </button>
              <button
                className="btn"
                disabled={busy}
                onClick={() =>
                  confirm(
                    "Withdraw this pass and release capacity? Refunds must be processed separately. Re-sync offline gates.",
                  ) && run("/pass", { id: p.id, voidPass: true })
                }
              >
                Withdraw
              </button>
            </>
          )}
        </div>
      ))}
      {page > 1 && (
        <button className="btn" onClick={() => N(page - 1)}>
          Previous
        </button>
      )}
      {passes.length === 50 && (
        <button className="btn" onClick={() => N(page + 1)}>
          Next
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
function ManageWorkspace({ tenant }: { tenant: string }) {
  const base = "/owner/organizers/" + encodeURIComponent(tenant);
  const [list, L] = useState<Listing[]>([]),
    [orders, O] = useState<any[]>([]),
    [edit, S] = useState<Listing | null>(),
    [passes, P] = useState(""),
    [error, E] = useState(""),
    [settings, U] = useState<any>();
  async function load() {
    const [rows, bookings, settings] = await Promise.all([
      api(base + "/listings"),
      api(base + "/bookings"),
      api(base + "/upi"),
    ]);
    L(rows);
    O(bookings);
    U(settings);
  }
  useEffect(() => {
    load().catch((e) => E(e.message));
  }, [base]);
  return (
    <>
      <section className="bm-box control-panel">
        <div className="control-line">
          <h3>Events and passes</h3>
          <button className="gold" onClick={() => S(null)}>
            New event
          </button>
        </div>
        {edit !== undefined ? (
          <>
            <button onClick={() => S(undefined)}>Cancel</button>
            <ListingEditor
              base={base}
              r={edit || undefined}
              done={async () => {
                await load();
                S(undefined);
              }}
            />
          </>
        ) : (
          list.map((r) => (
            <div key={r.id}>
              <div className="control-line">
                <span>
                  <b>{r.name}</b>
                  <small>
                    {r.deleted_at
                      ? "Deleted"
                      : r.published
                        ? "Published"
                        : "Private"}{" "}
                    · {r.venue}
                  </small>
                </span>
                {!r.deleted_at && (
                  <button onClick={() => S(r)}>Edit listing</button>
                )}
                <button onClick={() => P(passes === r.id ? "" : r.id)}>
                  {passes === r.id ? "Close passes" : "Manage passes"}
                </button>
                <button
                  onClick={async () => {
                    if (
                      !confirm(
                        r.deleted_at
                          ? "Restore privately?"
                          : "Close sales and remove this event from the homepage?",
                      )
                    )
                      return;
                    try {
                      await api(base + "/manage", {
                        kind: r.deleted_at ? "restoreEvent" : "deleteEvent",
                        requestId: crypto.randomUUID(),
                        input: { event_id: r.id },
                      });
                      await load();
                    } catch (e: any) {
                      E(e.message);
                    }
                  }}
                >
                  {r.deleted_at ? "Restore" : "Delete event"}
                </button>
              </div>
              {passes === r.id && (
                <PassManager base={base} event={r} done={load} />
              )}
            </div>
          ))
        )}
        {error && <p role="alert">{error}</p>}
      </section>
      {settings && <UpiSettings base={base} settings={settings} done={load} />}
      <section className="bm-box control-panel">
        <div className="control-line">
          <h3>Payments</h3>
          <button onClick={() => load().catch((e) => E(e.message))}>
            Refresh
          </button>
        </div>
        {orders.length === 0 && <p>No online bookings yet.</p>}
        {orders.map((o) => (
          <div className="control-line" key={o.id}>
            <span>
              {o.name} · {o.buyer} · {price(o.total)}
              <small>
                {o.provider} · {o.state}
              </small>
            </span>
            <Review base={base} row={o} done={load} />
          </div>
        ))}
      </section>
      <Agreements base={base + "/agreements"} platform />
    </>
  );
}
export function OrganizerOffice({
  tenants,
}: {
  tenants: { id: string; name: string }[];
}) {
  const [id, I] = useState(tenants[0]?.id || "");
  return (
    <>
      <label className="bm-box control-panel">
        Organizer
        <select value={id} onChange={(e) => I(e.target.value)}>
          {tenants.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </label>
      {id && <ManageWorkspace key={id} tenant={id} />}
    </>
  );
}
export function HomepageEditor() {
  const [data, D] = useState<any>(),
    [ad, A] = useState<any>(),
    [msg, M] = useState(""),
    [busy, B] = useState(false);
  const load = async () => D(await api("/owner/homepage"));
  useEffect(() => {
    load().catch((e) => M(e.message));
  }, []);
  async function save(path: string, fields: any) {
    B(true);
    M("");
    try {
      await api("/owner/" + path, fields);
      await load();
      A(undefined);
      M("Changes saved.");
    } catch (err: any) {
      M(err.message);
    } finally {
      B(false);
    }
  }
  const c = data?.content;
  return (
    <div className="control-panel">
      {msg && <p role="status">{msg}</p>}
      {data && (
        <>
          <section className="bm-box">
            <h3>Landing page</h3>
            <form
              className="form"
              onSubmit={async (e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget),
                  file = f.get("hero") as File;
                try {
                  await save("homepage", {
                    title: f.get("title"),
                    featured: f.get("featured"),
                    intro: f.get("intro"),
                    label: f.get("label"),
                    accent: f.get("accent"),
                    hero: file.size
                      ? await upload(file, 650000)
                      : f.has("remove")
                        ? ""
                        : c.hero || "",
                  });
                } catch (e: any) {
                  M(e.message);
                }
              }}
            >
              <label>
                Section label
                <input name="label" maxLength={60} defaultValue={c.label} />
              </label>
              <label>
                Headline
                <input name="title" maxLength={54} defaultValue={c.title} />
              </label>
              <label>
                Introduction
                <textarea name="intro" maxLength={240} defaultValue={c.intro} />
              </label>
              <label>
                Accent color
                <input
                  name="accent"
                  type="color"
                  defaultValue={c.accent || "#ffdb2e"}
                />
              </label>
              <label>
                Featured event
                <select
                  key={c.featured || "auto"}
                  name="featured"
                  defaultValue={c.featured || ""}
                >
                  <option value="">Automatic · next available event</option>
                  {data.events?.map(
                    (event: {
                      slug: string;
                      name: string;
                      organizer: string;
                    }) => (
                      <option key={event.slug} value={event.slug}>
                        {event.name} · {event.organizer}
                      </option>
                    ),
                  )}
                </select>
              </label>
              <label>
                Hero image (up to 650 KB)
                <input name="hero" type="file" accept={imageTypes} />
              </label>
              {c.hero && (
                <>
                  <img width={230} src={c.hero} alt="Current hero" />
                  <label>
                    <input type="checkbox" name="remove" /> Use featured event
                    image
                  </label>
                </>
              )}
              <button className="gold" disabled={busy}>
                Save homepage
              </button>
              <a href="/" target="_blank" rel="noreferrer">
                View homepage ↗
              </a>
            </form>
          </section>
          <section className="bm-box">
            <div className="control-line">
              <h3>Banners and videos</h3>
              <button onClick={() => A({ active: false, position: 0 })}>
                Add promotion
              </button>
            </div>
            {ad && (
              <form
                className="form control-item"
                key={ad.id || "add"}
                onSubmit={async (e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget),
                    file = f.get("file") as File;
                  try {
                    await save("promotions", {
                      ...ad,
                      title: f.get("title"),
                      href: f.get("href"),
                      position: Number(f.get("position")),
                      placement: f.get("placement"),
                      active: f.has("active"),
                      upload: file.size
                        ? await upload(file, adFileLimit(file))
                        : undefined,
                    });
                  } catch (err: any) {
                    M(err.message);
                  }
                }}
              >
                <label>
                  Title and accessible description
                  <input
                    required
                    name="title"
                    maxLength={140}
                    defaultValue={ad.title}
                  />
                </label>
                <label>
                  HTTPS destination (optional)
                  <input type="url" name="href" defaultValue={ad.href} />
                </label>
                <label>
                  Image up to 650 KB or MP4 / WebM up to 8 MB
                  <input
                    name="file"
                    type="file"
                    required={!ad.id}
                    accept={imageTypes + ",video/mp4,video/webm"}
                  />
                </label>
                <label>
                  Placement
                  <select
                    name="placement"
                    defaultValue={ad.placement || "programme"}
                  >
                    <option value="top">Above headline</option>
                    <option value="programme">Before events</option>
                    <option value="bottom">After events</option>
                  </select>
                </label>
                <label>
                  Display order
                  <input
                    type="number"
                    name="position"
                    min="0"
                    max="9999"
                    defaultValue={ad.position}
                    required
                  />
                </label>
                <label>
                  <input
                    type="checkbox"
                    name="active"
                    defaultChecked={ad.active}
                  />{" "}
                  Active
                </label>
                <div className="control-line">
                  <button className="gold" disabled={busy}>
                    Save promotion
                  </button>
                  <button type="button" onClick={() => A(undefined)}>
                    Cancel
                  </button>
                </div>
              </form>
            )}
            {data.promotions.map((r: any) => (
              <div key={r.id} className="control-line">
                <span>
                  <b>{r.title}</b>
                  <small>
                    {r.mime} · {r.placement} · {r.position} ·{" "}
                    {r.active ? "Live" : "Inactive"}
                  </small>
                </span>
                <button onClick={() => A(r)}>Edit</button>
                <button
                  disabled={busy}
                  onClick={() =>
                    save("promotions", { ...r, active: !r.active })
                  }
                >
                  {r.active ? "Deactivate" : "Activate"}
                </button>
                <button
                  disabled={busy}
                  onClick={() =>
                    confirm("Delete this promotion and its media?") &&
                    save("promotions", { ...r, remove: true })
                  }
                >
                  Delete
                </button>
              </div>
            ))}
          </section>
        </>
      )}
    </div>
  );
}
function adFileLimit(file: File) {
  return file.type.startsWith("video/") ? 8 * 1024 * 1024 : 650000;
}
