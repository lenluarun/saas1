import {
  ArrowRight,
  Check,
  Sparkles,
  Store,
  TrendingUp,
  Layers,
  Building2,
  Blocks,
  Mail,
  Minus,
  type LucideIcon,
} from "lucide-react";
import { Nav, PublicFooter } from "./Programme";
import { googleAllowance, googleExtraPrice } from "../../shared/workspacePlans";
import "./pricing.css";
import { PlanFinder } from "./PlanFinder";
import { useEffect, useState } from "react";
import { loadApi } from "../offline";
import { money } from "../../shared/model";

type Plan = {
  name: string;
  monthly?: number;
  annual?: number;
  trialDays?: number;
  features?: Record<string, boolean>;
  limits?: Record<string, number | null>;
};
const limits = [
  "staff",
  "products",
  "invoices",
  "events",
  "tickets",
  "branches",
];
const features = {
  retail: "Point of sale",
  commerce: "Online orders",
  events: "Event tickets",
};

const positioning: Record<string, [string, LucideIcon]> = {
  Free: ["Run your first sale or small event.", Sparkles],
  Starter: ["Keep daily sales and stock in sync.", Store],
  Growth: ["Give a growing team room to sell.", TrendingUp],
  Professional: ["Coordinate teams across locations.", Layers],
  Enterprise: ["Manage high volumes across branches.", Building2],
  Custom: ["Build a plan around your operation.", Blocks],
};
const rupees = (v: number) => money(v, v % 100 ? 2 : 0, "INR");
const savings = (p: Plan) =>
  Math.max(0, 12 * (p.monthly || 0) - (p.annual ?? Infinity));
export function Pricing() {
  const custom = location.pathname.split("/")[2] === "custom";
  const yearly = location.pathname.split("/")[2] === "yearly" ||
    (custom && new URLSearchParams(location.search).get("period")==="yearly");
  const [plans, setPlans] = useState<Plan[]>(),
    [failed, setFailed] = useState(false),
    [attempt, retry] = useState(0);
  useEffect(() => {
    let version = 0;
    async function refresh() {
      const request = ++version;
      try {
        const result = await loadApi("/public/plans", 10000);
        if (request !== version) return;
        setPlans(result);
        setFailed(false);
      } catch {
        if (request === version) setFailed(true);
      }
    }
    function refreshVisible() {
      if (!document.hidden) void refresh();
    }
    function onStorage(e: StorageEvent) {
      if (e.key === "lenlu.plans.updated") void refresh();
    }
    void refresh();
    const timer = window.setInterval(refreshVisible, 15000);
    document.addEventListener("visibilitychange", refreshVisible);
    window.addEventListener("online", refreshVisible);
    window.addEventListener("storage", onStorage);
    return () => {
      ++version;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshVisible);
      window.removeEventListener("online", refreshVisible);
      window.removeEventListener("storage", onStorage);
    };
  }, [attempt]);
  const warning = failed && (
    <section role="alert">
      {plans ? "Prices may be out of date." : "Prices could not load."}{" "}
      <button
        className="btn"
        onClick={() => {
          setFailed(false);
          retry(attempt + 1);
        }}
      >
        Try again
      </button>
    </section>
  );
  const bestSaving = Math.max(
    0,
    ...(plans || []).map((p) =>
      p.monthly && p.annual != null
        ? Math.floor((savings(p) * 100) / (12 * p.monthly))
        : 0,
    ),
  );
  return (
    <main className="press plans-page">
      <div className="pressframe">
        <Nav />
        <div className="plans-wrap">
          {custom && <>
            <a className="finder-back" href="/pricing">← Compare all plans</a>
            <h1 className="finder-title">Pricing for your business</h1>
            <PlanFinder plans={plans} failed={failed} yearly={yearly}/>
          </>}
          {!custom && <>
          <header className="plans-heading">
            <div>
              <p className="plans-kicker">Plans &amp; pricing</p>
              <h1>
                Start free. <span>Grow your way.</span>
              </h1>
              <p>
                From your first receipt to your next branch. Choose a plan in
                Indian rupees.
              </p>
            </div>
            <nav className="plans-period" aria-label="Billing period">
              <a
                href="/pricing/monthly"
                aria-current={!yearly ? "page" : undefined}
              >
                Monthly
              </a>
              <a
                href="/pricing/yearly"
                aria-current={yearly ? "page" : undefined}
              >
                Yearly
                {bestSaving > 0 && <span>Save up to {bestSaving}%</span>}
              </a>
            </nav>
          </header>
          <a className="finder-banner" href={"/pricing/custom?period="+(yearly?"yearly":"monthly")}>
            <div><strong>Need custom pricing?</strong><span>Choose your tools, staff and capacity for a personalised plan.</span></div>
            <b>Build my plan <ArrowRight size={18}/></b>
          </a>
          </>}
          {warning}
          {!custom && <>
          {!plans && !failed && <p role="status">Loading plans…</p>}
          <div className={"pricing-grid" + (yearly ? " yearly" : "")}>
            {plans?.map((p) => {
              const [description, Icon] = positioning[p.name] || ["", Store];
              const customPlan = p.name === "Custom";
              const price = yearly ? p.annual : p.monthly;
              const cost = customPlan && !price ? undefined : price;
              const free = p.name === "Free" && cost === 0;
              const growth = p.name === "Growth";
              const accounts = googleAllowance(p.name);
              const saved = customPlan && !cost ? 0 : savings(p);
              const included = Object.entries(features).filter(
                ([k]) => p.features?.[k],
              );
              return (
                <section key={p.name} className={growth ? "growth-plan" : ""}>
                  <div className="plan-title">
                    <Icon size={25} strokeWidth={2.3} aria-hidden="true" />
                    <h2>{p.name}</h2>
                    {growth && <span>For growing teams</span>}
                  </div>
                  <p>{description}</p>
                  <div className="plan-price">
                    {cost != null ? (
                      <div>
                        <strong>{rupees(cost)}</strong> /{" "}
                        {yearly ? "year" : "month"}
                      </div>
                    ) : (
                      <strong>{customPlan?"By quote":"Let’s talk"}</strong>
                    )}
                    <div className="plan-benefit">
                      {yearly && saved > 0 ? (
                        <b>Save {rupees(saved)} a year</b>
                      ) : null}
                      {!!p.trialDays && <span>{p.trialDays}-day trial</span>}
                      {yearly && !!cost && (
                        <small>
                          Equivalent to {rupees(Math.round(cost / 12))} per
                          month
                        </small>
                      )}
                    </div>
                  </div>
                  <a
                    className="plan-action"
                    href={
                      customPlan ? "/pricing/custom?period="+(yearly?"yearly":"monthly") : free
                        ? "/signup"
                        : "/contact?plan=" +
                          encodeURIComponent(p.name) +
                          "&period=" +
                          (yearly ? "yearly" : "monthly")
                    }
                  >
                    {free
                      ? "Create a free account"
                      : p.name === "Custom"
                        ? "Build my plan"
                        : "Enquire about " + p.name}
                    <ArrowRight size={17} />
                  </a>
                  {customPlan && !cost ? <div className="plan-includes"><p><Check size={16}/>Choose the tools and capacity you need</p><p><Check size={16}/>Request monthly or yearly terms</p></div> : <div className="plan-includes">
                    {included.map(([k, v]) => (
                      <p key={k}>
                        <Check size={16} />
                        {v}
                      </p>
                    ))}
                    <p>
                      {accounts === 0 ? (
                        <Minus size={16} />
                      ) : (
                        <Mail size={16} />
                      )}
                      {accounts === 0
                        ? "No Google Workspace connection"
                        : (accounts ?? "Unlimited") +
                          " Google Workspace account" +
                          (accounts === 1 ? "" : "s")}
                    </p>
                    {growth && (
                      <small>
                        Extra Google accounts · {rupees(googleExtraPrice)} each
                        per month
                      </small>
                    )}
                  </div>}
                  {p.limits && (!customPlan || !!cost) && (
                    <dl>
                      {limits.map((k) => (
                        <div key={k}>
                          <dt>{k === "staff" ? "Staff members" : k}</dt>
                          <dd>
                            {p.limits?.[k]?.toLocaleString("en-IN") ??
                              "Unlimited"}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  )}
                </section>
              );
            })}
          </div>
          <div className="plan-help">
            <div>
              <h2>Need more sending capacity?</h2>
              <p>
                On Growth, add Google accounts for {rupees(googleExtraPrice)}{" "}
                each per month. Extra accounts are billed monthly even with
                yearly plans. Activation follows payment confirmation.
              </p>
            </div>
            <a className="plan-action" href="/contact?plan=Growth&addon=google">
              Request an add-on <ArrowRight size={17} />
            </a>
          </div>
          <p className="plans-note">
            Connect your own Google accounts. Google’s sending limits apply to
            each account. Contact Lenlu Groups to confirm taxes, trial and
            renewal terms.
          </p>
          </>}
        </div>
        <PublicFooter />
      </div>
    </main>
  );
}
