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
export function monthlyContract(t: {
  plan: string;
  monthly_fee?: number;
  google_extras?: number;
}) {
  return (
    (t.monthly_fee ?? 0) +
    (t.plan === "Growth" ? (t.google_extras ?? 0) * googleExtraPrice : 0)
  );
}
