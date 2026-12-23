import { useEffect, useState } from "react";
import { api } from "../offline";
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
    let active = true;
    api("/public/plans")
      .then((p) => {
        if (active) setPlans(p);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [attempt]);
  if (failed)
    return (
      <section role="alert">
        Prices could not load.{" "}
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
  if (!plans) return <p role="status">Loading plans…</p>;
  return (
    <>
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
