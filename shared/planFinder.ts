// All rates and totals use integer paise. Discounts use basis points.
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
export type Service = keyof typeof work;
export type Field = keyof typeof quantities;
export const services = Object.keys(work) as Service[];
export const fields = Object.keys(quantities) as Field[];
export const maxUnits = 1_000_000_000;
export const maxRate = 1_000_000_000;
export const maxExtras = 30;

export type Need = {
  services: Service[];
  counts: Record<Field, number>;
  extras: { id: string; count: number }[];
  period: "monthly" | "yearly";
};
export type Rates = {
  base: number;
  discountBps: number;
  fees: Record<Service, number>;
  units: Record<Field, { price: number; included: number }>;
  extras: {id:string; name:string; unit:string; price:number; included?:number}[];
};
export type Publication = { version: number; rates: Rates };
export type RateState = {
  revision: number;
  draft: Rates | null;
  published: Publication | null;
};
export const applicable = (k: Field, selected: Service[]) => {
  if (k === "events" || k === "tickets") return selected.includes("events");
  if (k === "products") return selected.includes("retail") || selected.includes("commerce");
  return true;
};
export const amount = (paise: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency", currency: "INR", minimumFractionDigits: paise%100 ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(paise/100);

export type PriceLine = {
  name: string;
  quantity: number;
  included: number;
  price: number;
  total: number;
};
export function calculate(rates: Rates, need: Need) {
  const lines: PriceLine[] = [];
  const add = (name:string, price:number, quantity=1, included=0) => {
    if (!Number.isSafeInteger(quantity) || quantity<0 || quantity>maxUnits ||
        !Number.isSafeInteger(price) || price<0 || price>maxRate ||
        !Number.isSafeInteger(included) || included<0 || included>maxUnits)
      throw Error("Check the price and quantity.");
    const total = price * Math.max(0, quantity - included);
    if (!Number.isSafeInteger(total)) throw Error("Quantity exceeds the calculator limit.");
    if (quantity) lines.push({name, price, quantity, included, total});
  };
  if (!need.services.length || new Set(need.services).size !== need.services.length ||
      need.services.some(k=>!services.includes(k))) throw Error("Check the selected features.");
  if (rates.base) add("Base fee", rates.base);
  for (const key of services)
    if (need.services.includes(key)) add(work[key], rates.fees[key]);
  for (const key of fields) {
    if (!applicable(key,need.services) && need.counts[key] !== 0)
      throw Error("One quantity requires a feature you did not select.");
    const { price, included }=rates.units[key];
    add(quantities[key], price, need.counts[key], included);
  }
  const seen = new Set<string>();
  for (const item of need.extras) {
    const extra = rates.extras.find(x=>x.id===item.id);
    if (!extra || seen.has(item.id) || item.count<1 || (!extra.unit && item.count!==1))
      throw Error("Check the selected add-ons.");
    seen.add(item.id);
    add(extra.unit ? extra.name+" ("+extra.unit+")" : extra.name, extra.price, item.count, extra.unit ? extra.included ?? 0 : 0);
  }
  const monthly = lines.reduce((sum,row)=>sum+row.total,0);
  if (!Number.isSafeInteger(monthly*12)) throw Error("Quantity exceeds the calculator limit.");
  if (!Number.isInteger(rates.discountBps) || rates.discountBps<0 || rates.discountBps>10000)
    throw Error("Check the yearly discount.");
  // Round just once at the end of the full year. Handle half a paisa consistently.
  const yearly = Number((BigInt(monthly)*12n*BigInt(10000-rates.discountBps)+5000n)/10000n);
  return {lines, monthly, yearly, saving:monthly*12-yearly,
    total:need.period==="yearly"?yearly:monthly};
}
