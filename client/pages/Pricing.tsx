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

export function Pricing() {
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
  if (!plans) return warning || <p role="status">Loading plans…</p>;
  return (
    <>
      {warning}
      <p>
        Compare monthly and annual prices in Indian rupees. Contact Lenlu Groups
        to confirm taxes and renewal terms.
      </p>
      <div className="pricing-grid">
        {plans.map((p) => (
          <section key={p.name}>
            <h2>{p.name}</h2>
            {p.monthly != null && p.annual != null ? (
              <div className="plan-price">
                <div>
                  <strong>{money(p.monthly, p.monthly % 100 ? 2 : 0)}</strong> /
                  month
                </div>
                <div>{money(p.annual, p.annual % 100 ? 2 : 0)} / year</div>
                {!!p.trialDays && <span>{p.trialDays}-day trial</span>}
              </div>
            ) : (
              <p>Contact for pricing</p>
            )}
            {p.features && (
              <p>
                {Object.entries(features)
                  .filter(([k]) => p.features?.[k])
                  .map(([, v]) => v)
                  .join(" · ")}
              </p>
            )}
            {p.limits && (
              <dl>
                {limits.map((k) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd>
                      {p.limits?.[k]?.toLocaleString("en-IN") ?? "Unlimited"}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
            <a
              className="btn"
              href={"/contact?plan=" + encodeURIComponent(p.name)}
            >
              Enquire about {p.name} →
            </a>
          </section>
        ))}
      </div>
      <a href="/signup" className="btn primary">
        Create a business account
      </a>
    </>
  );
}
