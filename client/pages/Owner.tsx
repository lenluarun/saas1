import { FeaturePricing } from "./FeaturePricing";
import {
  googleAllowance,
  googleExtraPrice,
  annualPrice,
  monthlyContract,
} from "../../shared/workspacePlans";
import { useEffect, useState } from "react";
import {
  Activity,
  BarChart3,
  Building2,
  CreditCard,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Plus,
  Settings,
  Users,
  FileText,
  ArrowUpRight,
  Download,
  Shield,
  Store,
  Ticket,
} from "lucide-react";
import { api, loadApi } from "../offline";
import Security from "./Security";
import { HomepageEditor, OrganizerOffice } from "./Platform";
import "./owner.css";
const reports: Record<string, string> = {
  notifications: "notifications",
  users: "staff",
  buyers: "portal_accounts",
  customers: "customers",
  sales: "sales",
  payments: "payments",
  checkout: "gateway_sessions",
  invoices: "bills",
  events: "events",
  orders: "orders",
  bookings: "bookings",
  products: "products",
  tickets: "tickets",
  returns: "returns",
  audit: "audit",
  jobs: "outbox",
  history: "login_history",
  sessions: "sessions",
  branches: "branches",
};
const groups: [string, [string, string, any][]][] = [
  [
    "Overview",
    [
      ["dashboard", "Dashboard", LayoutDashboard],
      ["analytics", "Analytics", BarChart3],
      ["audit", "Activity log", Activity],
      ["notifications", "Enquiries", FileText],
    ],
  ],
  [
    "Businesses",
    [
      ["businesses", "All businesses", Building2],
      ["branches", "Branches", Store],
      ["subscriptions", "Subscription plans", CreditCard],
      ["feature-pricing", "Feature pricing", CreditCard],
      ["branding", "Branding & access", Settings],
    ],
  ],
  [
    "People",
    [
      ["users", "Staff & roles", Users],
      ["buyers", "Booking accounts", Users],
      ["customers", "Customers", Users],
      ["sessions", "Active sessions", Shield],
      ["history", "Login history", Activity],
    ],
  ],
  [
    "Commerce",
    [
      ["sales", "Sales", Store],
      ["invoices", "Invoices", FileText],
      ["payments", "Payments", CreditCard],
      ["checkout", "Payment links", CreditCard],
      ["products", "Products", Store],
      ["orders", "Orders", Store],
      ["returns", "Returns", Store],
    ],
  ],
  [
    "Events",
    [
      ["organizers", "Organizer controls", Building2],
      ["homepage", "Homepage & ads", FileText],
      ["events", "All events", Ticket],
      ["bookings", "Bookings", Ticket],
      ["tickets", "Tickets", Ticket],
    ],
  ],
  [
    "System",
    [
      ["jobs", "Background jobs", Activity],
      ["settings", "System & integrations", Settings],
      ["security", "Account security", Shield],
    ],
  ],
];
const money = (p: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(p / 100);
function ContractEstimate({edit}:{edit:any}) {
  const monthly = edit.previewFee ?? edit.monthly_fee ?? 0;
  const discount = edit.previewDiscount ?? edit.annual_discount ?? 0;
  const annual = annualPrice(monthly,discount);
  const extras = (edit.chosenPlan ?? edit.plan)==="Growth" ?
    googleExtraPrice * Number(edit.chosenExtras ?? edit.google_extras ?? 0) : 0;
  if (!Number.isSafeInteger(monthly) || monthly<0 || discount<0 || discount>100 || extras<0) return null;
  return <div className="control-item" aria-live="polite">
    <strong>Contract preview</strong>
    <div className="bm-row"><span>Monthly base</span><b>{money(monthly)}</b></div>
    <div className="bm-row"><span>Yearly base after discount</span><b>{money(annual)}</b></div>
    <div className="bm-row"><span>Yearly savings</span><b>{money(monthly*12-annual)}</b></div>
    {!!extras && <small>Workspace add-ons are billed separately at {money(extras)} per month.</small>}
  </div>;
}
const modules = ["retail", "commerce", "events"];
const limits = [
  "staff",
  "products",
  "invoices",
  "events",
  "tickets",
  "branches",
];
const href = (s: string) => "/owner/" + s;
const display = (k: string, v: any) =>
  v == null
    ? "—"
    : [
          "total",
          "amount",
          "wallet",
          "price",
          "volume",
          "refunds",
          "monthly_fee",
        ].includes(k)
      ? money(v)
      : typeof v === "string" && /^\d{4}-\d\d-\d\dT/.test(v)
        ? new Date(v).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })
        : String(v);
function download(rows: any[], name: string) {
  if (!rows.length) return;
  const keys = Object.keys(rows[0]);
  const quote = (x: any) =>
    '"' +
    String(x ?? "")
      .replace(/^[\s]*[=+@-]/, "'$&")
      .replaceAll('"', '""') +
    '"';
  const csv = [keys, ...rows.map((row) => keys.map((k) => row[k]))]
    .map((line) => line.map(quote).join(","))
    .join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  a.download = name + ".csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function Trend({ data }: any) {
  const [hover, H] = useState<number | null>(null);
  const n = data.length / 2,
    now = data.slice(n),
    was = data.slice(0, n);
  const total = (r: any[]) => r.reduce((s, x) => s + x.volume, 0),
    max = Math.max(1, ...data.map((x: any) => x.volume));
  return (
    <section className="bm-box">
      <div className="bm-row">
        <div>
          <h3>Business sales</h3>
          <strong>{money(total(now))}</strong>
        </div>
        <button onClick={() => download(data, "sales-by-day")}>
          <Download size={15} /> CSV
        </button>
      </div>
      <p>
        {hover != null
          ? now[hover].date +
            " · " +
            money(now[hover].volume) +
            " / " +
            money(was[hover].volume)
          : "Previous " + n + " days · " + money(total(was))}
      </p>
      {total(data) ? (
        <div className="bm-chart">
          {now.map((v: any, i: number) => (
            <button
              key={v.date}
              onFocus={() => H(i)}
              onMouseEnter={() => H(i)}
              onMouseLeave={() => H(null)}
              aria-label={v.date + " " + money(v.volume)}
            >
              <i style={{ height: (100 * v.volume) / max + "%" }} />
              <i style={{ height: (100 * was[i].volume) / max + "%" }} />
            </button>
          ))}
        </div>
      ) : (
        <div className="bm-empty">No completed sales in either period</div>
      )}
      <div className="bm-row">
        <small>{now[0].date}</small>
        <small>Current · Previous</small>
        <small>{now.at(-1).date}</small>
      </div>
    </section>
  );
}
function BusinessOwnerInvite({
  tenant,
}: {
  tenant: { id: string; name: string; ownerCount?: number };
}) {
  const [link, setLink] = useState(""),
    [err, setError] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <details className="bm-box control-panel">
      <summary>{tenant.ownerCount === 0 ? "Invite the first owner for " : "Invite another owner for "}{tenant.name}</summary>
      <p>
        Business owners can manage this workspace and its payments. Existing
        owners keep access. This invitation grants no platform privileges.
      </p>
      {link ? (
        <div>
          <label>
            Private invitation link
            <input readOnly value={link} onFocus={(e) => e.target.select()} />
          </label>
          <p>
            Share privately with the approved owner. The link works once for the
            specified email and expires in one hour.
          </p>
          <button type="button" onClick={() => setLink("")}>
            Hide link
          </button>
        </div>
      ) : (
        <form
          className="form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (busy) return;
            const form = e.currentTarget,
              fields = Object.fromEntries(new FormData(form));
            if (
              !confirm(
                "Give " +
                  fields.email +
                  " owner access to " +
                  tenant.name +
                  " when they accept?",
              )
            )
              return;
            setBusy(true);
            setError("");
            try {
              const result = await api("/owner/business-owner-invite", {
                id: tenant.id,
                ...fields,
              });
              setLink(location.origin + "/join#" + result.token);
            } catch (error: any) {
              setError(error.message);
            } finally {
              form.reset();
              setBusy(false);
            }
          }}
        >
          <label>
            New owner email
            <input type="email" name="email" autoComplete="off" required />
          </label>
          <label>
            Confirm your platform password
            <input
              name="password"
              type="password"
              required
              autoComplete="current-password"
            />
          </label>
          <label>
            Authenticator or recovery code if enabled
            <input name="code" autoComplete="one-time-code" maxLength={32} />
          </label>
          {err && <p role="alert">{err}</p>}
          <button className="gold" disabled={busy}>
            Create private invitation
          </button>
        </form>
      )}
    </details>
  );
}

export default function Owner({ user, logout, toggle, legacy }: any) {
  const tab = location.pathname.split("/")[2] || "dashboard";
  const title =
    groups.flatMap((g) => g[1]).find((r) => r[0] === tab)?.[1] || "Dashboard";
  const [data, D] = useState<any>(),
    [overviewError, setOverviewError] = useState(""),
    [recordsError, setRecordsError] = useState(""),
    [days, Y] = useState(30),
    [error, E] = useState(""),
    [msg, M] = useState(""),
    [open, O] = useState(false),
    [record, R] = useState<any>(),
    [search, S] = useState(""),
    [page, P] = useState(1),
    [sort, T] = useState(""),
    [order, A] = useState("-1"),
    [customerBusy, setCustomerBusy] = useState(false),
    [edit, B] = useState<any>(),
    [plan, L] = useState("Free"),
    [tick, U] = useState(0);
  useEffect(() => {
    if (tab === "branding" || tab === "security" || tab === "feature-pricing") return;
    const section =
      tab === "settings" || tab === "businesses"
        ? tab
        : reports[tab] ||
            ["subscriptions", "organizers", "homepage"].includes(tab)
          ? "directory"
          : "dashboard";
    let live = true;
    const refresh = () =>
      loadApi("/owner/overview?days=" + days + "&section=" + section, 20000)
        .then((v) => {
          if (!live) return;
          D(v);
          setOverviewError("");
        })
        .catch((e) => {
          if (live) setOverviewError(e.message);
        });
    void refresh();
    const id = setInterval(refresh, 30000);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, [days, tick, tab]);
  useEffect(() => {
    let live = true;
    if (reports[tab]) {
      const timer = setTimeout(
        () =>
          loadApi(
            "/owner/records/" +
              reports[tab] +
              "?" +
              new URLSearchParams({ search, page: String(page), order, sort }),
          )
            .then((v) => {
              if (!live) return;
              R(v);
              setRecordsError("");
            })
            .catch((e) => {
              if (live) setRecordsError(e.message);
            }),
        200,
      );
      return () => {
        live = false;
        clearTimeout(timer);
      };
    }
  }, [page, search, sort, order, tick, tab]);
  async function save(path: string, body: any) {
    if (path === "/owner/customer") setCustomerBusy(true);
    E("");
    M("");
    try {
      await api(path, body);
      if (path === "/owner/plan") {
        try {
          localStorage.setItem("lenlu.plans.updated", String(Date.now()));
        } catch {
          // Pricing also polls when browser storage is disabled.
        }
      }
      if (path === "/owner/support") {
        location.assign("/staff");
        return;
      }
      U((v) => v + 1);
      B(null);
      M("Saved");
      window.scrollTo(0, 0);
    } catch (e: any) {
      E(e.message);
      window.scrollTo(0, 0);
    } finally {
      if (path === "/owner/customer") setCustomerBusy(false);
    }
  }
  const selected = data?.configured.find((p: any) => p.name === plan);
  const flags = (v: any) => (
    <div className="bm-row">
      {modules.map((k) => (
        <label key={k}>
          <input
            type="checkbox"
            name={"feature." + k}
            defaultChecked={v?.features[k] ?? true}
          />{" "}
          {k}
        </label>
      ))}
    </div>
  );
  const collect = (f: FormData) =>
    Object.fromEntries(modules.map((k) => [k, f.has("feature." + k)]));
  const tenants = data?.tenants.filter((v: any) =>
    [v.name, v.slug, v.status, v.plan]
      .join(" ")
      .toLowerCase()
      .includes(search.toLowerCase()),
  );
  const filter = (
    <input
      aria-label="Filter records"
      placeholder="Filter records…"
      value={search}
      onChange={(e) => {
        S(e.target.value);
        P(1);
      }}
    />
  );
  const counts = data?.counts;
  return (
    <div className={"bm-owner " + (open ? "expanded" : "")}>
      <aside>
        <a href="/owner" className="bm-logo">
          <img src="/mark.svg" width="33" alt="" />
          Lenlu BM
        </a>
        <span>SUPER ADMIN</span>
        {groups.map(([group, links]) => (
          <div key={group}>
            <b>{group}</b>
            {links.map(([key, label, Icon]) => (
              <a
                key={key}
                aria-current={key === tab ? "page" : undefined}
                href={href(key)}
              >
                <Icon size={16} />
                {label}
              </a>
            ))}
          </div>
        ))}
        <button onClick={logout}>
          <LogOut size={16} /> Sign out
        </button>
      </aside>
      <main>
        <header>
          <button aria-label="Toggle navigation" onClick={() => O(!open)}>
            <Menu size={18} />
          </button>
          <span>Platform / {title}</span>
          <a href="/staff">
            Workspace <ArrowUpRight size={15} />
          </a>
          <button aria-label="Switch theme" onClick={toggle}>
            <Moon size={16} />
          </button>
          <a href="/owner/security">{user.name}</a>
        </header>
        <article>
          <div className="bm-row">
            <h1>{title}</h1>
            {["dashboard", "analytics"].includes(tab) && (
              <select
                aria-label="Report period"
                value={days}
                onChange={(e) => Y(+e.target.value)}
              >
                {[7, 30, 90].map((d) => (
                  <option key={d} value={d}>
                    Last {d} days
                  </option>
                ))}
              </select>
            )}
            {tab === "businesses" && (
              <button className="gold" onClick={() => B({})}>
                <Plus size={16} /> Add business
              </button>
            )}
          </div>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          {msg && <p role="status">{msg}</p>}
          {(overviewError || recordsError) && (
            <div role="alert" className="bm-row">
              <span>{overviewError || recordsError}</span>
              <button
                onClick={() => {
                  setOverviewError("");
                  setRecordsError("");
                  U((v) => v + 1);
                }}
              >
                Try again
              </button>
            </div>
          )}
          {tab === "branding" ? (
            legacy
          ) : tab === "security" ? (
            <Security />
          ) : tab === "feature-pricing" ? (
            <FeaturePricing />
          ) : !data && !(tab === "users" && record) ? (
            !overviewError && <p role="status">Loading platform records…</p>
          ) : tab === "homepage" ? (
            <HomepageEditor />
          ) : tab === "organizers" ? (
            <OrganizerOffice tenants={data.tenants} />
          ) : tab === "settings" ? (
            <>
              <div className="bm-grid">
                <section className="bm-box">
                  <h3>System status</h3>
                  <p>
                    {data.runtime} · {data.release}
                  </p>
                  <p>
                    MongoDB and API checked{" "}
                    {new Date(data.checked).toLocaleTimeString()}
                  </p>
                  <p>Reporting timezone · Asia/Kolkata</p>
                </section>
                <section className="bm-box">
                  <h3>Workspace integrations</h3>
                  {Object.entries(data.integrations).map(([k, v]) => (
                    <p className="bm-row" key={k}>
                      {k}
                      <b>{v ? "Configured" : "Not configured"}</b>
                    </p>
                  ))}
                </section>
              </div>
              <form
                className="bm-box form"
                autoComplete="off"
                onSubmit={(e) => {
                  e.preventDefault();
                  const { id, password, ...fields } = Object.fromEntries(
                    new FormData(e.currentTarget),
                  );
                  const keys = Object.fromEntries(
                    Object.entries(fields).filter(([, v]) => v),
                  );
                  if (
                    confirm("Update the selected business’s provider settings?")
                  ) {
                    void save("/owner/gateways", { id, password, keys });
                    e.currentTarget.reset();
                  }
                }}
              >
                <h3>Payment and delivery providers</h3>
                <p>
                  Enter sandbox keys for testing. Blank fields keep their
                  current values. Saved keys cannot be displayed.
                </p>
                <label>
                  Business
                  <select name="id">
                    {data.tenants.map((t: any) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </label>
                {[
                  "STRIPE_KEY",
                  "STRIPE_WEBHOOK_SECRET",
                  "STRIPE_BOOKING_SECRET",
                  "RAZORPAY_KEY",
                  "RAZORPAY_SECRET",
                  "RAZORPAY_WEBHOOK_SECRET",
                  "WA_PHONE_ID",
                  "WA_TOKEN",
                  "SMTP_URL",
                  "MAIL_FROM",
                ].map((k) => (
                  <label key={k}>
                    {k.replaceAll("_", " ")}
                    <input
                      name={k}
                      type="password"
                      autoComplete="new-password"
                    />
                  </label>
                ))}
                <label>
                  Confirm your current password
                  <input
                    name="password"
                    type="password"
                    required
                    autoComplete="current-password"
                  />
                </label>
                <button className="gold">Update credentials</button>
              </form>
            </>
          ) : tab === "businesses" ? (
            <>
              {!edit && data.pending?.length>0 && (
                <section className="bm-box">
                  <h3>Workspace requests</h3>
                  {data.pending.map(({workspaceRequest:r}:any)=>{
                    const business=data.tenants.find((t:any)=>t.id===r.tenant);
                    return business && <div className="bm-row" key={r.id}>
                      <span style={{overflowWrap:"anywhere",minWidth:0}}>{business.name} · {r.request}</span>
                      <button onClick={()=>B(business)}>Review request</button>
                    </div>;
                  })}
                </section>
              )}
              {edit && (
                <form
                  className="bm-box form"
                  key={edit.id || "new"}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const f = new FormData(e.currentTarget),
                      fields = Object.fromEntries(f);
                    if (!edit.id)
                      return void save("/agency", { create: true, ...fields });
                    if (
                      fields.status !== edit.status &&
                      !confirm(
                        "Change access to " +
                          fields.status +
                          " for " +
                          edit.name +
                          "?",
                      )
                    )
                      return;
                    void save("/owner/business", {
                      ...fields,
                      id: edit.id,
                      features: collect(f),
                      monthly_fee: Math.round(+fields.monthly_fee * 100),
                      annual_discount: Number(fields.annual_discount || 0),
                      google_extras: Number(fields.google_extras || 0),
                      paymentConfirmed: f.has("paymentConfirmed"),
                      expires: fields.expires
                        ? new Date(
                            fields.expires + "T23:59:59+05:30",
                          ).toISOString()
                        : null,
                    });
                  }}
                >
                  <h3>{edit.id ? "Edit business" : "Create business"}</h3>
                  <label>
                    Business name
                    <input name="name" defaultValue={edit.name} required />
                  </label>
                  {!edit.id ? (
                    <>
                      {[
                        ["slug", "Subdomain slug", "text"],
                        ["owner", "Owner name", "text"],
                        ["email", "Owner email", "email"],
                        [
                          "password",
                          "Temporary password · 12+ characters",
                          "password",
                        ],
                      ].map(([k, label, type]) => (
                        <label key={k}>
                          {label}
                          <input
                            name={k}
                            type={type}
                            required
                            autoComplete="off"
                          />
                        </label>
                      ))}
                    </>
                  ) : (
                    <>
                      <label>
                        Status
                        <select name="status" defaultValue={edit.status}>
                          {["active", "suspended", "archived"].map((k) => (
                            <option key={k}>{k}</option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Plan
                        <select
                          name="plan"
                          defaultValue={edit.plan}
                          onChange={(e) => {
                            const fee = data.configured.find(
                              (p: any) => p.name === e.target.value,
                            )?.monthly;
                            B({
                              ...edit, chosenPlan: e.target.value,
                              chosenExtras: edit.google_extras || 0,
                              previewFee: fee ?? edit.previewFee,
                            });
                            if (fee != null)
                              (
                                e.target.form!.elements.namedItem(
                                  "monthly_fee",
                                ) as HTMLInputElement
                              ).value = String(fee / 100);
                          }}
                        >
                          {data.plans.map((k: string) => (
                            <option key={k}>{k}</option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Base monthly fee (₹)
                        <input
                          type="number"
                          min="0"
                          step=".01"
                          name="monthly_fee"
                          defaultValue={edit.monthly_fee / 100}
                          onChange={e=>B({...edit,previewFee:Math.round(Number(e.target.value)*100)})}
                          required
                        />
                      </label>
                      <label>
                        Contract name
                        <input
                          name="contract"
                          defaultValue={edit.contract || ""}
                          maxLength={100}
                          placeholder="Optional negotiated plan"
                        />
                      </label>
                      <label>
                        Billing period
                        <select
                          name="billing_cycle"
                          defaultValue={edit.billing_cycle || "monthly"}
                        >
                          <option value="monthly">Monthly</option>
                          <option value="yearly">Yearly</option>
                        </select>
                      </label>
                      <label>
                        Contract yearly discount (%)
                        <input
                          name="annual_discount"
                          type="number"
                          min="0"
                          max="100"
                          step=".01"
                          defaultValue={edit.annual_discount ?? 0}
                          onChange={e=>B({...edit,previewDiscount:Number(e.target.value)})}
                        />
                      </label>
                      <ContractEstimate edit={edit}/>
                      {(edit.chosenPlan ?? edit.plan) === "Growth" && (
                        <fieldset className="form">
                          <legend>Google Workspace add-ons</legend>
                          <label>
                            Paid extra accounts
                            <input
                              type="number"
                              min="0"
                              step="1"
                              required
                              name="google_extras"
                              value={
                                edit.chosenExtras ?? edit.google_extras ?? 0
                              }
                              onChange={(e) =>
                                B({ ...edit, chosenExtras: e.target.value })
                              }
                            />
                          </label>
                          <p>
                            One account included. Extras cost{" "}
                            {money(googleExtraPrice)} each per month. Monthly
                            add-ons total{" "}
                            {money(
                              googleExtraPrice *
                                Number(
                                  edit.chosenExtras ?? edit.google_extras ?? 0,
                                ),
                            )}
                            .
                          </p>
                          {Number(edit.chosenExtras ?? 0) >
                            (edit.google_extras || 0) && (
                            <label className="check">
                              <input
                                type="checkbox"
                                key={edit.chosenExtras}
                                name="paymentConfirmed"
                                required
                              />
                              I verified payment for these additional accounts.
                            </label>
                          )}
                          <small>
                            Saving changes access and contracted totals. Collect
                            payment separately.
                          </small>
                        </fieldset>
                      )}
                      <label>
                        Last day of access (IST)
                        <input
                          type="date"
                          name="expires"
                          defaultValue={edit.expires?.slice(0, 10)}
                        />
                      </label>
                      {flags(edit)}
                      {data.pending?.some((r:any)=>r.workspaceRequest.tenant===edit.id) && (
                        <fieldset className="form">
                          <legend>Workspace requests</legend>
                          <p>Review the plan, features and expiry above. Select a request to approve it when you save this business.</p>
                          {data.pending.filter((r:any)=>r.workspaceRequest.tenant===edit.id).map(({workspaceRequest:r,email,created_at}:any)=>(
                            <label className="check" key={r.id}>
                              <input type="radio" name="approveRequest" value={r.id}/>
                              <span style={{overflowWrap:"anywhere"}}>{r.request} · {email} · {new Date(created_at).toLocaleDateString()}</span>
                            </label>
                          ))}
                          <button type="button" onClick={e=>{
                            for(const radio of e.currentTarget.form!.querySelectorAll<HTMLInputElement>('input[name="approveRequest"]')) radio.checked=false;
                          }}>Clear selection</button>
                        </fieldset>
                      )}
                    </>
                  )}
                  <div className="bm-row">
                    <button className="gold">Save business</button>
                    <button type="button" onClick={() => B(null)}>
                      Cancel
                    </button>
                  </div>
                </form>
              )}
              {edit?.id &&
                edit.id !== user.tenant_id &&
                edit.status === "active" && (
                  <BusinessOwnerInvite key={"invite-" + edit.id} tenant={edit} />
                )}
              <section className="bm-box">
                <div className="bm-row">
                  {filter}
                  <button
                    onClick={() =>
                      download(
                        tenants.map(
                          ({
                            name,
                            plan,
                            monthly_fee,
                            billing_cycle,
                            annual_discount,
                            contract,
                            google_extras = 0,
                            status,
                            volume,
                          }: any) => ({
                            name,
                            plan,
                            monthly_fee,
                            google_extras,
                            billing_cycle,
                            annual_discount,
                            contract,
                            total_monthly: monthlyContract({
                              billing_cycle,
                              annual_discount,
                              plan,
                              monthly_fee,
                              google_extras,
                            }),
                            status,
                            volume,
                          }),
                        ),
                        "businesses",
                      )
                    }
                  >
                    Export CSV
                  </button>
                </div>
                {tenants.map((t: any) => (
                  <div className="bm-entry" key={t.id}>
                    <div>
                      <h3>{t.name}</h3>
                      {t.ownerCount === 0 && t.status === "active" ?
                        <p><strong>No owner linked</strong> · Edit this business to invite its approved owner.</p>
                        : <small>Owners · {t.ownerCount}</small>}
                      <small>
                        {t.contract || t.plan} · {money(monthlyContract(t))} /
                        month ·{" "}
                        {t.billing_cycle === "yearly" &&
                          "Base " +
                            money(
                              annualPrice(
                                t.monthly_fee,
                                t.annual_discount || 0,
                              ),
                            ) +
                            " / year · "}
                        {t.status}
                        {t.plan === "Growth" &&
                          t.google_extras > 0 &&
                          " · " + t.google_extras + " paid Google add-ons"}
                      </small>
                    </div>
                    <div>
                      {t.id !== user.tenant_id && t.status === "active" && (
                        <button
                          onClick={() =>
                            confirm(
                              "Start a logged, read-only session for 15 minutes?",
                            ) && save("/owner/support", { id: t.id })
                          }
                        >
                          Support
                        </button>
                      )}{" "}
                      <button
                        onClick={() => {
                          B(t);
                          window.scrollTo(0, 0);
                        }}
                      >
                        Edit
                      </button>
                    </div>
                  </div>
                ))}
                {!tenants.length && <p>No matching businesses</p>}
              </section>
            </>
          ) : tab === "subscriptions" ? (
            <section className="bm-box">
              <div className="bm-row">
                <h3>Plan terms</h3>
                <a href="/owner/feature-pricing">Set feature and quantity prices ↗</a>
                <a href="/owner/notifications">Custom pricing requests ↗</a>
                <select
                  aria-label="Plan"
                  value={plan}
                  onChange={(e) => L(e.target.value)}
                >
                  {data.plans.map((n: string) => (
                    <option key={n}>{n}</option>
                  ))}
                </select>
              </div>
              <p>
                {selected
                  ? "Prices and limits appear on the public Pricing page. Existing contracted prices stay unchanged."
                  : "Save to publish prices and limits on the Pricing page. Blank limits allow unlimited use."}
              </p>
              <form
                className="form"
                key={plan}
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  void save("/owner/plan", {
                    name: plan,
                    features: collect(f),
                    monthly: Math.round(Number(f.get("monthly")) * 100),
                    annual: Math.round(Number(f.get("annual")) * 100),
                    discount:
                      f.get("discount") === ""
                        ? null
                        : Number(f.get("discount")),
                    trialDays: Number(f.get("trialDays")),
                    limits: Object.fromEntries(
                      limits.map((k) => [
                        k,
                        f.get(k) === "" ? null : Number(f.get(k)),
                      ]),
                    ),
                  });
                }}
              >
                <div className="bm-grid">
                  {["monthly", "annual", "trialDays", ...limits].map((k, i) => (
                    <label key={k}>
                      {i < 2
                        ? k + " price (₹)"
                        : i === 2
                          ? "Trial days"
                          : "Maximum " + k}
                      <input
                        type="number"
                        step={i < 2 ? ".01" : "1"}
                        min="0"
                        required={i < 3}
                        name={k}
                        defaultValue={
                          i < 2
                            ? selected
                              ? selected[k] / 100
                              : ""
                            : i === 2
                              ? selected?.trialDays
                              : (selected?.limits[k] ?? "")
                        }
                      />
                    </label>
                  ))}
                </div>
                <label>
                  Yearly discount (%)
                  <input
                    name="discount"
                    type="number"
                    min="0"
                    max="100"
                    step=".01"
                    defaultValue={selected?.discount ?? ""}
                    placeholder="Leave blank to use the annual price"
                    onInput={(e) => {
                      const form = e.currentTarget.form!;
                      const annual = form.elements.namedItem(
                        "annual",
                      ) as HTMLInputElement;
                      annual.required = !e.currentTarget.value;
                      if (e.currentTarget.value)
                        annual.value = String(
                          annualPrice(
                            Math.round(
                              +(
                                form.elements.namedItem(
                                  "monthly",
                                ) as HTMLInputElement
                              ).value * 100,
                            ),
                            +e.currentTarget.value,
                          ) / 100,
                        );
                    }}
                  />
                </label>
                <small>
                  When set, the discount overrides the annual price and applies
                  to 12 monthly payments.
                </small>
                {flags(selected)}
                <button className="gold">Save plan</button>
              </form>
            </section>
          ) : reports[tab] ? (
            <>
              {tab === "notifications" && (
                <section className="bm-box">
                  <h3>Custom pricing requests</h3>
                  <p>Review the pricing breakdown and requested quantities below. To set an agreed rate, open All businesses, choose Edit and enter the contract name, monthly fee and yearly discount.</p>
                  <a href="/owner/businesses"><b>Set business pricing ↗</b></a>
                </section>
              )}
              {tab === "customers" &&
                (edit ? (
                  <form
                    key={edit.id || "new"}
                    className="bm-box form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const f = new FormData(e.currentTarget);
                      void save("/owner/customer", {
                        ...(edit.id
                          ? {
                              action: "edit",
                              id: edit.id,
                              profile_version: edit.profile_version ?? 0,
                              tenant_id: edit.tenant_id,
                            }
                          : {
                              action: "create",
                              tenant_id: f.get("tenant"),
                              phone: f.get("phone"),
                            }),
                        name: f.get("name"),
                        email: f.get("email"),
                      });
                    }}
                  >
                    <h3>{edit.id ? "Edit customer" : "Add customer"}</h3>
                    <label>
                      Business
                      <select
                        name="tenant"
                        required
                        disabled={!!edit.id}
                        defaultValue={edit.tenant_id || ""}
                      >
                        <option value="" disabled>
                          Choose a business
                        </option>
                        {data.tenants.map((t: any) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="bm-grid">
                      <label>
                        Customer name
                        <input
                          name="name"
                          required
                          maxLength={100}
                          defaultValue={edit.name}
                        />
                      </label>
                      <label>
                        Phone number
                        <input
                          name="phone"
                          type="tel"
                          required
                          disabled={!!edit.id}
                          maxLength={22}
                          defaultValue={edit.phone}
                        />
                      </label>
                      <label>
                        Customer email
                        <input
                          name="email"
                          type="email"
                          maxLength={250}
                          defaultValue={edit.email}
                        />
                      </label>
                    </div>
                    {edit.id && (
                      <small>
                        The phone number identifies this loyalty account.
                        Editing contact details preserves all balances and
                        receipts.
                      </small>
                    )}
                    <div className="bm-row">
                      <button type="button" onClick={() => B(null)}>
                        Cancel
                      </button>
                      <button className="gold" disabled={customerBusy}>
                        Save customer
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="bm-box bm-row">
                    <p>
                      Archived customers retain their balances and history.
                      Restore a customer to use their account at checkout.
                    </p>
                    <button
                      className="gold"
                      disabled={customerBusy}
                      onClick={() => B({})}
                    >
                      Add customer
                    </button>
                  </div>
                ))}
              {tab === "branches" && (
                <form
                  className="bm-box form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void save(
                      "/owner/branch",
                      Object.fromEntries(new FormData(e.currentTarget)),
                    );
                  }}
                >
                  <label>
                    Business
                    <select name="tenant_id">
                      {data.tenants.map((t: any) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Branch name
                    <input required name="name" />
                  </label>
                  <label>
                    Address
                    <input required name="address" />
                  </label>
                  <button>Add branch</button>
                </form>
              )}
              <section className="bm-box">
                <div className="bm-row">
                  {filter}
                  <button
                    disabled={!record?.rows.length}
                    onClick={() => download(record.rows, tab)}
                  >
                    Export page
                  </button>
                </div>
                {!record ? (
                  !recordsError && <p role="status">Loading…</p>
                ) : !record.rows.length ? (
                  <p className="bm-empty">No matching records</p>
                ) : (
                  <>
                    <div className="bm-table">
                      <table>
                        <thead>
                          <tr>
                            {tab === "customers" && <th>Manage</th>}
                            {record.fields.map((k: string) => (
                              <th key={k}>
                                <button
                                  onClick={() => {
                                    T(k);
                                    A(order === "1" ? "-1" : "1");
                                    P(1);
                                  }}
                                >
                                  {k.replaceAll("_", " ")}{" "}
                                  {sort === k
                                    ? order === "1"
                                      ? "↑"
                                      : "↓"
                                    : ""}
                                </button>
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {record.rows.map((r: any, i: number) => (
                            <tr key={i}>
                              {tab === "customers" && (
                                <td>
                                  {!r.archived_at && (
                                    <button
                                      disabled={customerBusy}
                                      onClick={async () => {
                                        setCustomerBusy(true);
                                        E("");
                                        M("");
                                        try {
                                          const row = await loadApi(
                                            "/owner/customer?" +
                                              new URLSearchParams({
                                                tenant_id: r.tenant_id,
                                                id: r.id,
                                              }),
                                          );
                                          if (row.archived_at)
                                            throw Error(
                                              "Refresh the directory to see the latest changes.",
                                            );
                                          B(row);
                                        } catch (e: any) {
                                          E(e.message);
                                        } finally {
                                          setCustomerBusy(false);
                                          window.scrollTo(0, 0);
                                        }
                                      }}
                                    >
                                      Edit
                                    </button>
                                  )}{" "}
                                  <button
                                    disabled={customerBusy}
                                    onClick={() => {
                                      const business =
                                        data.tenants.find(
                                          (t: any) => t.id === r.tenant_id,
                                        )?.name || r.tenant_id;
                                      if (
                                        !confirm(
                                          (r.archived_at
                                            ? "Restore "
                                            : "Archive ") +
                                            r.name +
                                            " at " +
                                            business +
                                            "? Sales, store credit and points will be retained.",
                                        )
                                      )
                                        return;
                                      void save("/owner/customer", {
                                        action: r.archived_at
                                          ? "restore"
                                          : "archive",
                                        tenant_id: r.tenant_id,
                                        id: r.id,
                                        profile_version: r.profile_version ?? 0,
                                      });
                                    }}
                                  >
                                    {r.archived_at ? "Restore" : "Archive"}
                                  </button>
                                </td>
                              )}
                              {record.fields.map((k: string) => (
                                <td key={k}>
                                  {k === "tenant_id" ? (
                                    data?.tenants.find(
                                      (t: any) => t.id === r[k],
                                    )?.name || r[k]
                                  ) : k === "role" &&
                                    tab === "users" &&
                                    r.agency &&
                                    r.role === "owner" &&
                                    r.platform_role === "SUPER_ADMIN" ? (
                                    "Platform owner"
                                  ) : k === "role" &&
                                    tab === "users" &&
                                    r.role !== "owner" &&
                                    r.department === "all" ? (
                                    <select
                                      aria-label={"Role for " + r.name}
                                      value={r.role}
                                      onChange={(e) =>
                                        confirm(
                                          "Change permissions and revoke current sessions?",
                                        ) &&
                                        save("/owner/role", {
                                          id: r.id,
                                          tenant_id: r.tenant_id,
                                          role: e.target.value,
                                        })
                                      }
                                    >
                                      {[
                                        "manager",
                                        "cashier",
                                        "floor",
                                        "packer",
                                        "gate",
                                      ].map((k) => (
                                        <option key={k}>{k}</option>
                                      ))}
                                    </select>
                                  ) : k === "device" ? (
                                    <button
                                      onClick={() =>
                                        confirm("Revoke this session?") &&
                                        save("/owner/revoke", {
                                          device: r.device,
                                        })
                                      }
                                    >
                                      Revoke
                                    </button>
                                  ) : (
                                    tab === 'notifications' && k === 'message' ? <div style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',width:'min(62vw, 460px)',lineHeight:1.55}}>{r[k]}</div> : display(k, r[k])
                                  )}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
                {record && (
                  <div className="bm-row">
                    <button disabled={page === 1} onClick={() => P(page - 1)}>
                      Previous
                    </button>
                    <span>
                      Page {page} · {record.total} records
                    </span>
                    <button
                      disabled={page * 25 >= record.total}
                      onClick={() => P(page + 1)}
                    >
                      Next
                    </button>
                  </div>
                )}
              </section>
            </>
          ) : (
            <>
              <div className="bm-metrics">
                {[
                  ["Businesses", data.tenants.length, "businesses"],
                  ["Active accounts", data.active, "businesses"],
                  ["Users online", data.online, "sessions"],
                  ["Monthly contracted", money(data.mrr), "subscriptions"],
                ].map(([label, n, key]) => (
                  <a key={label} href={href(key)}>
                    <span>
                      {label}
                      <ArrowUpRight size={16} />
                    </span>
                    <strong>{n}</strong>
                  </a>
                ))}
              </div>
              <div className="bm-grid">
                <Trend data={data.trend} />
                <section className="bm-box">
                  <h3>Billing & subscriptions</h3>
                  {[
                    ["Annual run rate", money(data.mrr * 12)],
                    ["Unpaid bills", money(data.outstanding)],
                    ["Sales today", money(data.trend.at(-1).volume)],
                    [
                      "Refunded sales in period",
                      money(
                        data.trend
                          .slice(days)
                          .reduce((s: number, r: any) => s + r.refunds, 0),
                      ),
                    ],
                    [
                      "Expiring in 30 days",
                      tenants.filter(
                        (t: any) =>
                          t.expires &&
                          +new Date(t.expires) > Date.now() &&
                          +new Date(t.expires) < Date.now() + 2592000000,
                      ).length,
                    ],
                    [
                      "Suspended",
                      tenants.filter((t: any) => t.status === "suspended")
                        .length,
                    ],
                  ].map(([k, v]) => (
                    <div key={k} className="bm-entry">
                      {k}
                      <b>{v}</b>
                    </div>
                  ))}
                </section>
              </div>
              <h2>Across businesses</h2>
              <div className="bm-metrics">
                {[
                  ["Staff", counts.staff, "users"],
                  ["Buyers", counts.portal_accounts, "buyers"],
                  ["Customers", counts.customers, "customers"],
                  ["Retail products", counts.products, "products"],
                  ["Sales", counts.sales, "sales"],
                  ["Orders", counts.orders, "orders"],
                  ["Events", counts.events, "events"],
                  ["Tickets issued", counts.tickets, "tickets"],
                ].map(([k, n, key]) => (
                  <a key={k} href={href(key)}>
                    <span>
                      {k}
                      <ArrowUpRight size={15} />
                    </span>
                    <strong>{n}</strong>
                  </a>
                ))}
              </div>
              <small>
                INR · Asia/Kolkata · Updated{" "}
                {new Date(data.checked).toLocaleTimeString()}
              </small>
            </>
          )}
        </article>
      </main>
    </div>
  );
}
