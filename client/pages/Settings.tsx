import { annualPrice, googleExtraPrice } from "../../shared/workspacePlans";
import { Agreements } from "./Platform";
import { checkTaxId } from "../../shared/gst";
import { Delivery } from "./Delivery";
import { Google } from "./Google";
import { QR } from "./Receipts";
import { upiUri } from "../../shared/model";
import { Branches, Invitation } from "./Enrollment";
import { useEffect, useState } from "react";
import {
  Activity,
  Building2,
  Check,
  ChevronRight,
  Cloud,
  Database,
  Layers3,
  Mail,
  Palette,
  Plus,
  RefreshCw,
  Save,
  UserPlus,
  Users,
} from "lucide-react";
import { api, pending, sync } from "../offline";
import { CardHead, Empty, Form, Head, initial, useWS } from "../ui";
import { roleLabels, money, type Tenant } from "../../shared/model";
function Subscription({tenant:t}: {tenant: Tenant}) {
  const yearly = t.billing_cycle === "yearly";
  const base = t.monthly_fee;
  const discount = t.annual_discount || 0;
  const extras = t.plan === "Growth" ? (t.google_extras || 0) * googleExtraPrice : 0;
  return <section className="card compact">
    <CardHead title={t.contract || t.plan + " plan"} sub={t.name + " · " + (yearly ? "Yearly" : "Monthly") + " billing"}/>
    <div className="form pad">
      <h3>{base == null ? "Contact the platform owner for your rate" :
        money(yearly ? annualPrice(base, discount) : base, 2, "INR") + (yearly ? " per year" : " per month")}</h3>
      {yearly && base != null && discount > 0 && <p>{discount}% yearly discount · Save {money(12*base - annualPrice(base, discount), 2, "INR")} per year</p>}
      {extras > 0 && <p>Additional Google accounts cost {money(extras,2,"INR")} per month, billed separately.</p>}
      {t.expires && <p>Access until {new Date(t.expires).toLocaleDateString("en-IN")}</p>}
      <p>Need a different rate or more capacity?</p>
      <a href={"/pricing/custom?period="+(yearly?"yearly":"monthly")} className="btn primary">Request custom pricing</a>
    </div>
  </section>;
}
export function Settings() {
  const { d, act, modal, refresh, notice } = useWS(),
    [tab, T] = useState(d.user.role === "owner" ? "Branding" : "Team"),
    [queue, Q] = useState<any[]>([]),
    [error, E] = useState("");
  useEffect(() => {
    pending(d).then(Q);
  }, [d, tab]);
  return (
    <>
      <Head
        title="Settings"
        sub="Manage your workspace preferences and team."
      />
      <div className="tabs">
        {(d.user.role === "owner"
          ? [
              "Branding",
              "Team",
              ...(d.tenant.parent_id ? [] : ["Branches"]),
              "Integrations",
              ...(!(d.user as any).support &&
              (!d.user.department || d.user.department === "all") &&
              !d.user.event_id
                ? ["Google Workspace", "PDF delivery", "Agreements", "My subscription"]
                : []),
              "Offline sync",
            ]
          : ["Team", "Offline sync"]
        ).map((t) => (
          <button
            key={t}
            className={tab === t ? "on" : ""}
            onClick={() => T(t)}
          >
            {t}
          </button>
        ))}
      </div>
      {tab === "My subscription" ? (
        <Subscription tenant={d.tenant} />
      ) : tab === "Agreements" ? (
        <Agreements />
      ) : tab === "PDF delivery" ? (
        <Delivery />
      ) : tab === "Google Workspace" ? (
        <Google />
      ) : tab === "Branding" ? (
        <section className="card compact">
          <CardHead
            title="Workspace branding"
            sub="Applied to the workspace and customer receipts."
          />
          <form
            className="form pad"
            onSubmit={async (e) => {
              e.preventDefault();
              const values = Object.fromEntries(new FormData(e.currentTarget));
              const { name, ...brand } = values;
              try {
                brand.taxId = checkTaxId(
                  String(brand.taxId),
                  String(brand.taxSystem),
                  d.tenant.brand,
                );
                await api("/settings", {
                  name,
                  brand: { ...d.tenant.brand, ...brand },
                });
                await refresh();
                notice("Branding updated");
                E("");
              } catch (err) {
                E((err as Error).message);
              }
            }}
          >
            {[
              [
                "couponCode",
                "Register coupon code",
                d.tenant.brand.couponCode || "",
                "text",
              ],
              [
                "couponPercent",
                "Coupon discount (%)",
                d.tenant.brand.couponPercent || 0,
                "number",
              ],

              ["name", "Business name", d.tenant.name, "text"],
              ...(d.user.agency
                ? [
                    [
                      "domain",
                      "Custom domain",
                      d.tenant.brand.domain || "",
                      "text",
                    ],
                  ]
                : []),
              ["logo", "Logo URL", d.tenant.brand.logo || "", "url"],
              ["primary", "Primary color", d.tenant.brand.primary, "color"],
              [
                "secondary",
                "Secondary color",
                d.tenant.brand.secondary,
                "color",
              ],
              ["address", "Business address", d.tenant.brand.address, "text"],
              [
                "taxId",
                "Tax registration number",
                d.tenant.brand.taxId,
                "text",
              ],
              ["footer", "Receipt footer", d.tenant.brand.footer, "text"],
            ].map(([k, l, v, type]) => (
              <label key={k}>
                {l}
                <input
                  name={k}
                  type={type}
                  defaultValue={v}
                  required={k === "name"}
                />
              </label>
            ))}
            <MerchantUpi />
            <label>
              Currency
              <select
                name="currency"
                defaultValue={d.tenant.brand.currency || "INR"}
              >
                {["INR"].map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
              <small>Set before the first sale.</small>
            </label>
            <label>
              Invoice tax system
              <select
                name="taxSystem"
                defaultValue={d.tenant.brand.taxSystem || "Sales tax"}
              >
                {[
                  "Sales tax",
                  "VAT",
                  "GST",
                  "GST (intra-state)",
                  "GST (inter-state)",
                ].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
            {error && <p className="error">{error}</p>}
            <button className="btn primary">
              <Save size={15} />
              Save branding
            </button>
          </form>
        </section>
      ) : tab === "Branches" ? (
        <Branches />
      ) : tab === "Team" ? (
        <section className="card">
          <CardHead title="Team members" sub={d.staff.length + " members"}>
            {d.user.role === "owner" && (
              <button className="btn" onClick={() => modal(<Invitation />)}>
                Invite staff
              </button>
            )}
            <button
              className="btn primary"
              onClick={() =>
                modal(
                  <Form
                    title="Add team member"
                    fields={[
                      { name: "name", label: "Full name" },
                      { name: "email", label: "Sign-in email", type: "email" },
                      {
                        name: "password",
                        label: "Password (12+ characters)",
                        type: "password",
                      },
                      {
                        name: "department",
                        label: "Workspace",
                        options: ["all", "grocery", "events", "business"],
                      },
                      {
                        name: "role",
                        label: "Role",
                        options: Object.entries(roleLabels)
                          .filter(
                            ([k]) =>
                              d.user.role === "owner" ||
                              !["owner", "manager"].includes(k),
                          )
                          .map(([value, label]) => ({ value, label })),
                      },
                    ]}
                    submit={(v) => act("staff", v)}
                  />,
                )
              }
            >
              <UserPlus size={15} />
              Add member
            </button>
          </CardHead>
          {d.staff.map((u) => (
            <div className="listrow" key={u.id}>
              <div className="idcell">
                <span className="avatar tint">{initial(u.name)}</span>
                <div>
                  <b>{u.name}</b>
                  <small>{(u as any).email}</small>
                </div>
              </div>
              <span>
                {roleLabels[u.role]} · {u.department || "all"}{" "}
                {u.event_id && d.events.find((e) => e.id === u.event_id)?.name}
              </span>
            </div>
          ))}
        </section>
      ) : tab === "Integrations" ? (
        <section className="card">
          <CardHead
            title="Service connections"
            sub="Open PDF delivery to set up email and WhatsApp. The platform owner manages payments."
          />
          <div className="integrationgrid">
            {Object.entries(d.integrations).map(([name, on]) => (
              <div className="integration" key={name}>
                <div className="metricicon sage">
                  <Cloud size={16} />
                </div>
                <b>{name}</b>
                <span className={"status " + (on ? "green" : "neutral")}>
                  <i />
                  {on ? "Configured" : "Unconfigured"}
                </span>
              </div>
            ))}
          </div>
        </section>
      ) : (
        <section className="card">
          <CardHead
            title="Device sync queue"
            sub="Pending sales and gate entries for this operator."
          >
            <button
              className="btn"
              onClick={async () => {
                try {
                  await sync(d);
                  await refresh();
                  Q(await pending(d));
                  notice("Sync attempted");
                } catch (e) {
                  notice((e as Error).message);
                }
              }}
            >
              <RefreshCw size={15} />
              Sync now
            </button>
          </CardHead>
          {queue.length ? (
            queue.map((r) => (
              <div className="listrow" key={r.id}>
                <div>
                  <b>{r.kind}</b>
                  <small>{r.id}</small>
                </div>
                <span>{r.error || "Queued"}</span>
              </div>
            ))
          ) : (
            <Empty>All device changes are synced.</Empty>
          )}
        </section>
      )}
    </>
  );
}
export function Agency() {
  const { d, go, modal, notice, refresh } = useWS(),
    [data, D] = useState<any>(),
    [err, E] = useState("");
  const load = () =>
    api("/agency")
      .then(D)
      .catch((e) => E(e.message));
  useEffect(() => {
    load();
  }, []);
  return (
    <>
      <Head
        title="SaaS owner dashboard"
        sub="Manage client subscriptions, branding and feature access."
      >
        <button
          className="btn primary"
          onClick={() =>
            modal(
              <Form
                title="Create client workspace"
                fields={[
                  { name: "name", label: "Business name" },
                  { name: "slug", label: "Subdomain slug" },
                  { name: "owner", label: "Owner name" },
                  {
                    name: "email",
                    label: "Owner sign-in email",
                    type: "email",
                  },
                  {
                    name: "password",
                    label: "Owner password (12+ characters)",
                    type: "password",
                  },
                ]}
                submit={async (v) => {
                  await api("/agency", { ...v, create: true });
                  await load();
                }}
              />,
            )
          }
        >
          <Plus size={15} />
          Create workspace
        </button>
      </Head>
      {err && <p className="error">{err}</p>}
      {data && (
        <>
          {data.tenants.length === 1 && !data.tenants[0].transactions && (
            <section className="card">
              <CardHead
                title={"Welcome to " + d.tenant.name}
                sub="Your workspace is ready. Start with your business details, or choose a task below."
              />
              <div className="actions wrap pad">
                <button className="btn primary" onClick={() => go("Settings")}>
                  <Building2 size={16} /> Business details
                </button>
                <button className="btn" onClick={() => go("Bill generator")}>
                  Create a bill
                </button>
                {d.tenant.features.retail && (
                  <button className="btn" onClick={() => go("Inventory")}>
                    Add products
                  </button>
                )}
                {d.tenant.features.events && (
                  <button
                    className="btn"
                    onClick={() =>
                      go(d.events.length ? "Booking office" : "Events")
                    }
                  >
                    {d.events.length ? "Publish events" : "Create an event"}
                  </button>
                )}
              </div>
            </section>
          )}
          <div className="kpis agencykpis">
            {[
              ["Client workspaces", data.tenants.length],
              [
                "Monthly recurring revenue",
                money(
                  data.tenants.reduce(
                    (a: number, t: any) => a + t.monthly_fee,
                    0,
                  ),
                  0,
                ),
              ],
              ["API requests", data.calls],
              ["Session database", data.sessions],
            ].map(([l, v]) => (
              <div className="kpicard" key={l}>
                <span className="muted">{l}</span>
                <strong>{v}</strong>
              </div>
            ))}
          </div>
          <section className="card">
            <CardHead
              title="Client workspaces"
              sub="Subscription and usage by business"
            />
            {data.tenants.map(
              (t: Tenant & { transactions: number; volume: number }) => (
                <div className="listrow" key={t.id}>
                  <div className="idcell">
                    <span className="metricicon peach">
                      <Building2 size={17} />
                    </span>
                    <div>
                      <b>{t.name}</b>
                      <small>
                        {t.slug} · {t.transactions.toLocaleString()}{" "}
                        transactions ·{" "}
                        {money(t.volume, 2, t.brand.currency || "INR")}
                      </small>
                    </div>
                  </div>
                  <div className="actions">
                    <span className="status neutral">{t.plan}</span>
                    <button
                      className="btn mini"
                      onClick={() =>
                        modal(
                          <TenantForm
                            t={t}
                            done={async () => {
                              await load();
                              await refresh();
                            }}
                          />,
                        )
                      }
                    >
                      Configure
                    </button>
                  </div>
                </div>
              ),
            )}
          </section>
        </>
      )}
    </>
  );
}
function TenantForm({ t, done }: { t: Tenant; done: () => Promise<void> }) {
  const { notice, close } = useWS(),
    [features, F] = useState(t.features),
    [error, E] = useState("");
  return (
    <>
      <h2>{t.name}</h2>
      <form
        className="form"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await api("/agency", {
              id: t.id,
              features,
              ...Object.fromEntries(new FormData(e.currentTarget)),
              monthly_fee: Math.round(
                Number(new FormData(e.currentTarget).get("monthly_fee")) * 100,
              ),
            });
            await done();
            close();
            notice("Client settings saved");
          } catch (e) {
            E((e as Error).message);
          }
        }}
      >
        <label>
          Subscription plan
          <select name="plan" defaultValue={t.plan}>
            {[
              "Free",
              "Starter",
              "Growth",
              "Professional",
              "Enterprise",
              "Custom",
            ].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label>
          Monthly subscription (INR)
          <input
            name="monthly_fee"
            type="number"
            min="0"
            step=".01"
            defaultValue={((t as any).monthly_fee || 0) / 100}
            required
          />
        </label>
        <label>
          Custom domain
          <input name="domain" defaultValue={t.brand.domain} />
        </label>
        <label>
          Logo URL
          <input name="logo" type="url" defaultValue={t.brand.logo} />
        </label>
        <div className="inlinefields">
          <label>
            Primary color
            <input name="primary" type="color" defaultValue={t.brand.primary} />
          </label>
          <label>
            Secondary color
            <input
              name="secondary"
              type="color"
              defaultValue={t.brand.secondary}
            />
          </label>
        </div>
        <label>
          Receipt footer
          <input name="footer" defaultValue={t.brand.footer} />
        </label>
        {[
          ["retail", "Retail POS"],
          ["commerce", "E-commerce"],
          ["events", "Event management"],
        ].map(([k, l]) => (
          <label className="check" key={k}>
            <input
              type="checkbox"
              checked={features[k] !== false}
              onChange={(e) => F({ ...features, [k]: e.target.checked })}
            />
            {l}
          </label>
        ))}
        {error && <p className="error">{error}</p>}
        <button className="btn primary">Save workspace</button>
      </form>
    </>
  );
}

function MerchantUpi() {
  const { d } = useWS(),
    [upi, setUpi] = useState(d.tenant.brand.upi || ""),
    [status, setStatus] = useState("");
  return (
    <section className="form">
      <label>
        Merchant UPI ID
        <input
          name="upi"
          value={upi}
          onChange={(e) => setUpi(e.target.value.trim())}
          placeholder="store@bank"
        />
      </label>
      <label>
        Read ID from UPI QR image
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            const url = URL.createObjectURL(file);
            try {
              if (file.size > 5000000) throw Error();
              const { BrowserQRCodeReader } = await import("@zxing/browser");
              const data = await new BrowserQRCodeReader().decodeFromImageUrl(
                url,
              );
              const uri = new URL(data.getText());
              const id = uri.searchParams.get("pa") || "";
              if (
                uri.protocol !== "upi:" ||
                uri.hostname !== "pay" ||
                !/^[a-zA-Z0-9._-]+@[a-zA-Z0-9.-]+$/.test(id)
              )
                throw Error();
              setUpi(id);
              setStatus(
                "Check the merchant ID before saving. Bills will use the actual amount due.",
              );
            } catch {
              setStatus(
                "Use a clear UPI QR image up to 5 MB, or enter the ID above.",
              );
            } finally {
              URL.revokeObjectURL(url);
            }
          }}
        />
      </label>
      {status && <small role="status">{status}</small>}
      {upi && upi.length < 200 && (
        <div>
          <QR
            size={118}
            value={upiUri({ name: d.tenant.name, brand: { upi } }, 100)}
          />
          <small>Preview · ₹1.00 · {upi}</small>
        </div>
      )}
    </section>
  );
}
