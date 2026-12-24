// Currency amounts are paise, including the monthly Growth add-on.
export const googleExtraPrice = 50000;
export function googleAllowance(plan: string, extras = 0): number | null {
  switch (plan) {
    case "Starter":
      return 1;
    case "Growth":
      return 1 + extras;
    case "Professional":
      return 3;
    case "Enterprise":
      return 10;
    case "Custom":
      return null;
    default:
      return 0;
  }
}
export function annualPrice(monthly: number, discount: number) {
  // Round once to paise using basis points.
  return Math.round(
    (monthly * 12 * (10000 - Math.round(discount * 100))) / 10000,
  );
}
export function monthlyContract(t: {
  plan: string;
  monthly_fee?: number;
  billing_cycle?: string;
  annual_discount?: number;
  google_extras?: number;
}) {
  return (
    (t.billing_cycle === "yearly"
      ? Math.round(annualPrice(t.monthly_fee ?? 0, t.annual_discount ?? 0) / 12)
      : (t.monthly_fee ?? 0)) +
    (t.plan === "Growth" ? (t.google_extras ?? 0) * googleExtraPrice : 0)
  );
}
