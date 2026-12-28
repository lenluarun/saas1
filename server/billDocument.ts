import { z } from "zod";
import { billAmount, type Tenant } from "../shared/model";
export const small = z.string().trim().min(1).max(160);
const item = z.object({
  label: small,
  discount: z.number().min(0).max(100).optional(),
  quantity: z.number().positive().max(10000),
  price: z.number().int().min(0).max(100000000),
  tax: z.number().min(0).max(100),
});
export const document = z.object({
  title: small,
  coupon: z.string().trim().toUpperCase().max(32).optional(),
  couponPercent: z.number().optional(),
  merchantUpi: z.boolean().optional(),
  customer: small,
  address: z.string().max(500),
  date: z.string().date(),
  due: z.string().date(),
  currency: z.enum(["INR"]),
  template: z.enum(["Grid", "Ledger", "Minimal"]),
  items: z.array(item).min(1).max(80),
  notes: z.string().max(900),
  payment: z
    .string()
    .max(1200)
    .refine((v) => {
      if (!v) return true;
      try {
        const u = new URL(v);
        return (
          (u.protocol === "https:" && !u.username && !u.password) ||
          (u.protocol === "upi:" &&
            u.hostname === "pay" &&
            !!u.searchParams.get("pa"))
        );
      } catch {
        return false;
      }
    }, "Use an HTTPS payment link or a UPI pay URI"),
});

export function priceDocument(d:z.infer<typeof document>,tenant:Tenant) {
  if(d.due<d.date) throw Error("Due date must be on or after the bill date");
  if(d.coupon && d.coupon!==tenant.brand.couponCode) throw Error("Unknown coupon code");
  d.couponPercent=d.coupon?tenant.brand.couponPercent||0:0;
  const {total}=billAmount(d.items,d.couponPercent);
  if(!Number.isSafeInteger(total)||total<0||total>2147483647)
    throw Error("Bill total exceeds the supported limit");
  return total;
}
