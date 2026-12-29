import { csv } from "../ui";
import { useEffect, useState, useRef } from "react";
import { api } from "../offline";
import type { Question } from "../../shared/tickets";
import type { EventRow } from "../../shared/model";
import { QuestionEditor, TicketFields } from "../TicketForm";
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
import type { PageOptions } from "../../shared/eventPage";
export type Listing = PageOptions & {
  id: string;
  name: string;
  venue: string;
  starts_at: string;
  ends_at: string;
  cover: string;
  slug: string;
  banner: string;
  theme?: string;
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
  create,
  copy,
  currency = "INR",
}: {
  r?: Listing;
  done: () => Promise<void>;
  base?: string;
  create?: (input: Record<string, unknown>, requestId: string) => Promise<void>;
  copy?: EventRow;
  currency?: string;
}) {
  const [err, E] = useState(""),
    [busy, B] = useState(false);
  const [requestId] = useState(() => crypto.randomUUID());
  const [tiers, setTiers] = useState(() =>
    (
      r?.tiers ||
      copy?.tiers || [
        {
          name: "General Admission",
          price: create ? 1500 : 0,
          capacity: create ? 100 : 1,
          group: 1,
        },
      ]
    ).map((t: Tier) => ({ ...t, key: crypto.randomUUID() })),
  );
  const [questions, setQuestions] = useState<Question[]>(copy?.questions || []);
  const [name, setName] = useState(
    r?.name || (copy ? copy.name + " (copy)" : ""),
  );
  const [venue, setVenue] = useState(r?.venue || copy?.venue || "");
  const [start, setStart] = useState(r ? local(r.starts_at) : "");
  const [end, setEnd] = useState(r ? local(r.ends_at) : "");
  const [slug, setSlug] = useState(
    r?.slug?.includes("--") ? "" : r?.slug || "",
  );
  const [category, setCategory] = useState(r?.category || "Events");
  const [description, setDescription] = useState(r?.description || "");
  const [info,showInfo]=useState(r?.info||{agenda:"",access:"",refunds:"",contact:""});
  const [theme, setTheme] = useState(r?.theme || "classic");
  const [poster, P] = useState(r?.cover || "hall"),
    [banner, H] = useState(r?.banner || "");
  const [publish, setPublish] = useState(!!r?.published);
  const link = slug || r?.slug;
  return (
    <form
      className="form control-panel listing-form"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        B(true);
        E("");
        try {
          const f = new FormData(e.currentTarget);
          const details = {
            name,
            venue,
            starts_at:
              r && start === local(r.starts_at)
                ? r.starts_at
                : new Date(start).toISOString(),
            ends_at:
              r && end === local(r.ends_at)
                ? r.ends_at
                : new Date(end).toISOString(),
            tiers: tiers.map((t, i) => ({
              name: t.name,
              price: Math.round(Number(f.get("price" + i)) * 100),
              capacity: Number(f.get("capacity" + i)),
              group: Number(f.get("group" + i)),
            })),
          };
          const page = {
            category,
            description,
            info,
            sales:{
              opens:f.get("salesOpen")?new Date(String(f.get("salesOpen"))).toISOString():null,
              closes:f.get("salesClose")?new Date(String(f.get("salesClose"))).toISOString():null,
              limit:Number(f.get("passLimit")),
            },
            theme,
            cover: poster,
            banner,
            slug: slug || undefined,
          };
          if (r)
            await api(base + "/listings", {
              ...page,
              id: r.id,
              pageVersion:r.pageVersion||0,
              published: publish,
              details,
            });
          else {
            const input = {
              ...details,
              page,
              publish,
              questions: questions.map((q) => ({
                ...q,
                options: q.options?.map((s) => s.trim()).filter(Boolean),
              })),
            };
            if (create) await create(input, requestId);
            else
              await api(base + "/manage", { kind: "event", input, requestId });
          }
          await done();
        } catch (error: any) {
          E(error.message);
        } finally {
          B(false);
        }
      }}
    >
      <h2>{r ? "Edit event" : "Create event"}</h2>
      <div className="control-pair">
        <label>
          Event name
          <input
            required
            maxLength={160}
            name="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label>
          Venue
          <input
            required
            maxLength={160}
            name="venue"
            value={venue}
            onChange={(e) => setVenue(e.target.value)}
          />
        </label>
        <label>
          Start
          <input
            type="datetime-local"
            step="1"
            name="start"
            required
            value={start}
            onChange={(e) => setStart(e.target.value)}
          />
        </label>
        <label>
          End
          <input
            type="datetime-local"
            step="1"
            name="end"
            required
            value={end}
            onChange={(e) => setEnd(e.target.value)}
          />
        </label>
      </div>
      <h3>Customize event page</h3>
      <div className="control-pair">
        <label>
          Short address · /e/
          <input
            name="slug"
            minLength={3}
            maxLength={60}
            pattern="[a-z0-9]+(-[a-z0-9]+)*"
            placeholder={r?.slug || "Automatic"}
            value={slug}
            onChange={(e) => setSlug(e.target.value.toLowerCase())}
          />
        </label>
        <label>
          Category
          <input
            required
            name="category"
            maxLength={160}
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          />
        </label>
      </div>
      <small>
        {r
          ? "Leave blank to keep the current link."
          : "Leave blank for an automatic link."}{" "}
        Use 3–60 letters, digits and single hyphens.
      </small>
      <label>
        Event description
        <textarea
          name="description"
          rows={3}
          maxLength={2400}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </label>
      <details className="event-options">
        <summary>Visitor information</summary>
        <p>Only completed sections appear on your public event page.</p>
        <label>Schedule and highlights<textarea name="agenda" rows={4} maxLength={2400}
          value={info.agenda} onChange={e=>showInfo({...info,agenda:e.target.value})}/></label>
        <label>Getting there and accessibility<textarea rows={3} maxLength={1200}
          value={info.access} onChange={e=>showInfo({...info,access:e.target.value})}/></label>
        <label>Cancellation and refund policy<textarea rows={3} maxLength={1200}
          value={info.refunds} onChange={e=>showInfo({...info,refunds:e.target.value})}/></label>
        <label>Public help email<input type="email" maxLength={250}
          value={info.contact} onChange={e=>showInfo({...info,contact:e.target.value})}/></label>
      </details>
      <details className="event-options">
        <summary>Online sales dates and booking limit</summary>
        <p>Times use this device’s time zone. Blank dates allow sales from publication until the event ends.</p>
        <label>Sales open<input type="datetime-local" step="1" name="salesOpen"
          defaultValue={r?.sales?.opens?local(r.sales.opens):""}/></label>
        <label>Sales close<input type="datetime-local" step="1" name="salesClose"
          defaultValue={r?.sales?.closes?local(r.sales.closes):""}/></label>
        <label>Maximum passes per booking<input type="number" min="1" max="20" step="1" required
          name="passLimit" defaultValue={r?.sales?.limit??20}/></label>
      </details>
      <label>
        Page theme
        <select
          name="theme"
          value={theme}
          onChange={(e) => setTheme(e.target.value)}
        >
          <option value="classic">Classic · Gold</option>
          <option value="ocean">Ocean · Blue</option>
          <option value="orchid">Orchid · Lilac</option>
          <option value="forest">Forest · Mint</option>
        </select>
      </label>
      <div className="control-pair">
        {(
          [
            ["Event poster", poster, P],
            ["Wide banner", banner, H],
          ] as const
        ).map(([label, value, set]) => (
          <div key={label} className="control-item">
            <label>
              {label}
              <input
                type="file"
                disabled={busy}
                accept={imageTypes}
                onChange={async (e) => {
                  const file = e.currentTarget.files?.[0];
                  if (!file) return;
                  e.currentTarget.value = "";
                  B(true);
                  try {
                    if (!imageTypes.split(",").includes(file.type))
                      throw Error("Choose a PNG, JPEG or WebP image");
                    const data = await upload(file, 650 * 1024);
                    const img = new Image();
                    img.src = data;
                    await img.decode();
                    set(data);
                    E("");
                  } catch (error: any) {
                    E(error.message);
                  } finally {
                    B(false);
                  }
                }}
              />
            </label>
            <small>PNG, JPEG or WebP up to 650 KB</small>
            {value && /^(data:|https:|\/media)/.test(value) && (
              <button
                type="button"
                className="btn"
                onClick={() => set(label === "Event poster" ? "hall" : "")}
              >
                Remove {label.toLowerCase()}
              </button>
            )}
          </div>
        ))}
      </div>
      <section
        className="event-preview"
        data-theme={theme}
        aria-label="Live page preview"
      >
        <div className="preview-bar">
          <b>Live page preview</b>
          <span>{link ? "/e/" + link : "Automatic address"}</span>
        </div>
        {banner && (
          <img
            className="preview-banner"
            src={banner}
            alt="Wide banner preview"
          />
        )}
        <div className="preview-body">
          <img
            src={
              /^(data:|https:|\/media)/.test(poster)
                ? poster
                : "/programme/" + poster + ".jpg"
            }
            alt="Event poster preview"
          />
          <div>
            <span>{category}</span>
            <h3>{name || "Event name"}</h3>
            <p>{description}</p>
            {Object.values(info).filter(Boolean).map((value,i)=>
              <p key={i} style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{value}</p>)}
            <strong>{venue}</strong>
            {start && (
              <small>
                {new Date(start).toLocaleString()}{" "}
                {end && "– " + new Date(end).toLocaleString()}
              </small>
            )}
          </div>
        </div>
        <div className="preview-passes">
          {tiers.map((t) => (
            <span key={t.key}>
              {t.name} · {currency} {(t.price / 100).toFixed(2)}
              {t.group > 1 ? " / " + t.group + " people" : ""}
            </span>
          ))}
        </div>
      </section>
      <h3>Pass types</h3>
      {tiers.map((t, i) => {
        function update(
          field: "name" | "price" | "capacity" | "group",
          value: string,
        ) {
          setTiers((current) =>
            current.map((row) =>
              row.key !== t.key
                ? row
                : {
                    ...row,
                    [field]:
                      field === "name"
                        ? value
                        : field === "price"
                          ? Math.round(Number(value) * 100)
                          : Number(value),
                  },
            ),
          );
        }
        return (
          <fieldset className="control-item" key={t.key}>
            <legend>Pass tier {i + 1}</legend>
            <div className="control-pair">
              <label>
                Pass name
                <input
                  required
                  name={"tier" + i}
                  value={t.name}
                  onChange={(e) => update("name", e.target.value)}
                />
              </label>
              <label>
                Price ({currency})
                <input
                  required
                  type="number"
                  min="0"
                  step=".01"
                  name={"price" + i}
                  defaultValue={t.price / 100}
                  onChange={(e) => update("price", e.target.value)}
                />
              </label>
              <label>
                Capacity in people
                <input
                  required
                  type="number"
                  min={Math.max(1, (t.sold || 0) + (t.held || 0))}
                  name={"capacity" + i}
                  defaultValue={t.capacity}
                  onChange={(e) => update("capacity", e.target.value)}
                />
              </label>
              <label>
                People per pass
                <input
                  required
                  type="number"
                  min="1"
                  max={Math.min(1000, t.capacity)}
                  name={"group" + i}
                  defaultValue={t.group}
                  onChange={(e) => update("group", e.target.value)}
                />
              </label>
            </div>
            <small>
              {t.sold || 0} issued · {t.held || 0} held ·{" "}
              {t.group > 0
                ? Math.max(
                    0,
                    Math.floor(
                      (t.capacity - (t.sold || 0) - (t.held || 0)) / t.group,
                    ),
                  )
                : 0}{" "}
              passes available
            </small>
            {tiers.length > 1 && !t.sold && !t.held && (
              <button
                type="button"
                className="btn"
                onClick={() => setTiers(tiers.filter((v) => v.key !== t.key))}
              >
                Remove tier
              </button>
            )}
          </fieldset>
        );
      })}
      {tiers.length < 30 && (
        <button
          type="button"
          className="btn"
          onClick={() =>
            setTiers([
              ...tiers,
              {
                key: crypto.randomUUID(),
                name: "",
                price: 0,
                capacity: 50,
                group: 1,
              },
            ])
          }
        >
          Add pass tier
        </button>
      )}
      {!r && <QuestionEditor fields={questions} onChange={setQuestions} />}
      <label className="check">
        <input
          type="checkbox"
          name="published"
          checked={publish}
          onChange={(e) => setPublish(e.target.checked)}
        />
        {r
          ? "Publish on the booking website"
          : "Publish on the homepage and open public bookings"}
      </label>
      <small>
        {publish
          ? "Public listing. Customers can book while tickets are available."
          : "Private event. The page and its address will be saved without opening bookings."}
      </small>
      {err && (
        <p className="error" role="alert">
          {err}
        </p>
      )}
      <button className="gold btn primary" disabled={busy}>
        {r ? "Save listing" : "Create event"}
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
      const result = await api(base, {
        id: selected.id,
        version: selected.version,
        action,
        ...fields,
      });
      S(action === "revise" ? await api(base + "/" + result.id) : undefined);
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
              {r.author} · {r.state.replaceAll("_", " ")} · v{r.version}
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
          {(selected.feedback || selected.requestedChanges) && <div className="control-item">
            <strong>Requested changes</strong>
            <p style={{ whiteSpace: "pre-wrap" }}>{selected.feedback || selected.requestedChanges}</p>
          </div>}
          {selected.author === side && selected.state === "revision_requested" && (
            <button disabled={busy} className="btn primary gold" onClick={() => {
              if (confirm("Archive the original terms and create a private copy to revise?")) void action("revise");
            }}>Prepare revision</button>
          )}
          {selected.author !== side && selected.state === "shared" && (
            <details><summary>Request changes</summary>
              <form className="form" onSubmit={e => {
                e.preventDefault();
                void action("request", {reason: new FormData(e.currentTarget).get("reason")});
              }}>
                <label>Requested changes<textarea required minLength={3} maxLength={1200} name="reason" rows={4}/></label>
                <button className="btn" disabled={busy}>Send request</button>
              </form>
            </details>
          )}
          {selected.history?.length > 0 && (
            <details>
              <summary>Version history</summary>
              {selected.history.map((entry: any) => (
                <p key={entry.version}>
                  v{entry.version} · {entry.state} · {entry.party} ·{" "}
                  {new Date(entry.at).toLocaleString()}
                </p>
              ))}
            </details>
          )}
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
              code: f.get("code"),
              password: f.get("password"),
            });
            (form.elements.namedItem("code") as HTMLInputElement).value = "";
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
        <label>Authenticator code if two-factor sign-in is enabled
          <input name="code" autoComplete="one-time-code" inputMode="numeric" maxLength={6}/>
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
  async function review(decision: string, amount?: number, note?: string, checkout?: string) {
    B(true);
    E("");
    try {
      await api(base + "/review", {
        id: r.id,
        decision,
        amount,
        note,
        reference: r.upi_ref,
        checkout,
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
        <form className="form" onSubmit={e => {
          e.preventDefault();
          const checkout = String(new FormData(e.currentTarget).get("checkout") || "").trim();
          void review("check", undefined, undefined, checkout || undefined);
        }}>
          {r.checkout_id ? <small>{r.checkout_id}</small> :
            <label>Recover with Stripe session ID (optional)
              <input name="checkout" maxLength={255} placeholder="cs_…"/>
            </label>}
          <button className="btn" disabled={busy}>Check Stripe</button>
        </form>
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
export function PaymentRegister({base, events, done}: {
  base: string; events: Listing[]; done: () => Promise<void>;
}) {
  const [query, setQuery] = useState({status:"",provider:"",event:"",search:"",page:0});
  const [data, setData] = useState<{rows:any[];hasMore:boolean}>();
  const [error, setError] = useState("");
  const seq = useRef(0);
  async function load() {
    const id = ++seq.current;
    try {
      const next = await api(base + "/reconciliation?" + new URLSearchParams({...query, page:String(query.page)}));
      if (seq.current === id) { setData(next); setError(""); }
    } catch (err:any) {
      if (seq.current === id) { setData(undefined); setError(err.message); }
    }
  }
  useEffect(() => {
    setData(undefined);
    void load();
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 20000);
    return () => { ++seq.current; clearInterval(timer); };
  }, [query, base]);
  const rows = data?.rows || [];
  const money = (value:number, currency:string) =>
    new Intl.NumberFormat("en-IN", {style:"currency",currency}).format(value / 100);
  const totals = new Map<string, number>();
  for (const row of rows) if (row.state === "paid")
    totals.set(row.currency, (totals.get(row.currency) || 0) + row.total);
  function exportPage() {
    csv("event-payments-" + (query.page+1) + ".csv", [
      ["Booking", "Created", "Event", "Buyer", "Company", "Tier", "Quantity", "Provider", "Status",
       "Currency", "Amount", "Reference", "UPI payee", "Checked", "Paid", "Review note"],
      ...rows.map(r=>[r.id, r.created_at, r.name, r.buyer, r.company, r.tier, r.quantity, r.provider,
        r.state, r.currency, (r.total/100).toFixed(2), r.upi_ref || r.checkout_id, r.upi_payee, r.checked_at, r.paid_at, r.review_note])
    ]);
  }
  return <section className="card bm-box control-panel mt">
    <div className="control-line">
      <h3>Website bookings · Payments</h3>
      <button className="btn" onClick={()=>void load()}>Refresh payments</button>
      <button className="btn" disabled={!rows.length} onClick={exportPage}>Export page CSV</button>
    </div>
    <form className="payment-filters" onSubmit={e=>{
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      setQuery({status:String(f.get("status")), provider:String(f.get("provider")),
        event:String(f.get("event")), search:String(f.get("search")), page:0});
    }} onReset={()=>setQuery({status:"",provider:"",event:"",search:"",page:0})}>
      <label>Payment search<input name="search" maxLength={80} placeholder="Buyer, booking or reference" /></label>
      <label>Event<select name="event"><option value="">All events</option>
        {events.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
      <label>Status<select name="status"><option value="">All statuses</option>
        <option value="review">Awaiting bank review</option><option value="reserved">All reserved</option>
        <option value="paid">Paid</option><option value="expired">Expired</option><option value="rejected">Rejected</option>
      </select></label>
      <label>Method<select name="provider"><option value="">All methods</option>
        <option value="upi">UPI</option><option value="stripe">Stripe</option><option value="free">Free</option>
      </select></label>
      <button className="btn primary gold">Filter payments</button>
      <button className="btn" type="reset">Clear filters</button>
    </form>
    {error && <p role="alert">{error}</p>}
    <p role="status">{!data ? (error ? "" : "Loading payments…") : !rows.length ? "No bookings on this page." :
      rows.length+" bookings · Paid on this page "+([...totals].map(([c,v])=>money(v,c)).join(" · ") || "—")}</p>
    {rows.map(r=><div key={r.id} className="control-line payment-entry">
      <div>
        <b>{r.name} · {money(r.total, r.currency)}</b>
        <small>{r.company || r.buyer} · {r.quantity} × {r.tier} · {r.provider} · {r.state}</small>
        <small>{new Date(r.created_at).toLocaleString()} · {r.id}</small>
        {r.paid_at && <small>Paid {new Date(r.paid_at).toLocaleString()}</small>}
      </div>
      <Review base={base} row={r} done={async()=>{ await Promise.all([load(),done()]); }}/>
    </div>)}
    <div className="control-line">
      <button className="btn" disabled={!query.page} onClick={()=>setQuery({...query,page:query.page-1})}>Previous payments</button>
      <span>Page {query.page+1}</span>
      <button className="btn" disabled={!data?.hasMore} onClick={()=>setQuery({...query,page:query.page+1})}>Next payments</button>
    </div>
  </section>;
}
function ManageWorkspace({ tenant }: { tenant: string }) {
  const base = "/owner/organizers/" + encodeURIComponent(tenant);
  const [list, L] = useState<Listing[]>([]),
    [edit, S] = useState<Listing | null>(),
    [passes, P] = useState(""),
    [error, E] = useState(""),
    [settings, U] = useState<any>();
  async function load() {
    const [rows, settings] = await Promise.all([
      api(base + "/listings"),
      api(base + "/upi"),
    ]);
    L(rows);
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
                  {r.published && !r.deleted_at && (
                    <a href={"/e/" + r.slug} target="_blank" rel="noreferrer">
                      /e/{r.slug} ↗
                    </a>
                  )}
                  {r.tiers.map((t) => (
                    <small key={t.name}>
                      {t.name} · {t.capacity} places · {t.sold || 0} issued ·{" "}
                      {t.held || 0} held · {t.available} passes left
                    </small>
                  ))}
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
      <PaymentRegister key={base} base={base} events={list} done={load} />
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
  const load = async (preserveForm = false) => {
    const fresh = await api("/owner/homepage");
    D((prev:any) => preserveForm && prev ? {...fresh,content:prev.content} : fresh);
  };
  useEffect(() => {
    load().catch((e) => M(e.message));
  }, []);
  async function save(path: string, fields: any) {
    B(true);
    M("");
    try {
      await api("/owner/" + path, fields);
      await load(path === "promotions");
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
            {!data.events?.length && (
              <p>
                No upcoming public events.{" "}
                <a href="/owner/organizers">Create or publish an event</a> to
                display a featured event and ticket prices.
              </p>
            )}
            <form
              key={c.revision || 0}
              className="form"
              onSubmit={async (e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget),
                  file = f.get("hero") as File;
                try {
                  await save("homepage", {
                    revision: c.revision || 0,
                    notice: f.get("notice"), noticeHref:f.get("noticeHref"),
                    cta: f.get("cta"), defaultService:f.get("defaultService"),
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
              <label>Announcement
                <input name="notice" maxLength={150} defaultValue={c.notice} placeholder="Leave empty to hide the announcement"/>
              </label>
              <label>Announcement link (HTTPS, optional)
                <input name="noticeHref" type="url" maxLength={1500} defaultValue={c.noticeHref}/>
              </label>
              <label>Sign-up button label
                <input name="cta" maxLength={32} placeholder="Get started" defaultValue={c.cta}/>
              </label>
              <label>Featured service and calculator starting point
                <select name="defaultService" defaultValue={c.defaultService || "events"}>
                  <option value="events">Events &amp; ticketing</option>
                  <option value="retail">Retail &amp; billing</option>
                  <option value="commerce">Online orders</option>
                </select>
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
                      startsAt: f.get("startsAt") ? new Date(String(f.get("startsAt"))).toISOString() : null,
                      endsAt: f.get("endsAt") ? new Date(String(f.get("endsAt"))).toISOString() : null,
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
                <fieldset className="form">
                  <legend>Promotion schedule</legend>
                  <small>Times in {Intl.DateTimeFormat().resolvedOptions().timeZone}. Leave blank to start immediately or run indefinitely.</small>
                  <label>Display from
                    <input type="datetime-local" name="startsAt" step="1" defaultValue={ad.startsAt ? local(ad.startsAt) : ""}/>
                  </label>
                  <label>Display until
                    <input type="datetime-local" name="endsAt" step="1" defaultValue={ad.endsAt ? local(ad.endsAt) : ""}/>
                  </label>
                </fieldset>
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
                    {!r.active ? "Inactive" : r.endsAt && Date.parse(r.endsAt)<=Date.now() ? "Ended" :
                      r.startsAt && Date.parse(r.startsAt)>Date.now() ? "Scheduled" : "Live"}
                    {r.startsAt && " · From " + new Date(r.startsAt).toLocaleString()}
                    {r.endsAt && " · Until " + new Date(r.endsAt).toLocaleString()}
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
