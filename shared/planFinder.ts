export const work = {
  events: "Events & ticketing",
  retail: "Billing & inventory",
  commerce: "Online orders",
};
export const quantities = {
  staff: "Staff members",
  branches: "Branches",
  events: "Events",
  tickets: "Tickets",
  products: "Products",
  invoices: "Invoices",
};
export type Need = {
  services: (keyof typeof work)[];
  counts: Record<keyof typeof quantities, number>;
  period: "monthly" | "yearly";
};
export type Plan = {
  name: string;
  monthly?: number;
  annual?: number;
  trialDays?: number;
  features?: Record<string, boolean>;
  limits?: Record<string, number | null>;
};
export function matchPlan(plans: Plan[], n: Need) {
  const price = (p: Plan) => n.period === "monthly" ? p.monthly : p.annual;
  if (!n.services.length) return;
  return plans
    .filter((p) => p.name !== "Custom" && price(p) != null &&
      n.services.every((k) => p.features?.[k]) &&
      Object.entries(n.counts).every(([k, count]) =>
        !count || (p.limits && Object.hasOwn(p.limits, k) &&
          (p.limits[k] == null || p.limits[k]! >= count))))
    .sort((a, b) => price(a)! - price(b)!)[0];
}
