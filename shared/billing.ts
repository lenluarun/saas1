import type { InvoiceLine } from "./model";

export const methods = ["Cash", "UPI", "Bank transfer", "Card", "Cheque"] as const;
export const categories = ["Supplies","Rent","Utilities","Payroll","Transport","Marketing","Maintenance","Other"] as const;
export type Method = typeof methods[number];

export type BillDoc = {
  title:string;
  customer:string;
  address:string;
  date:string;
  due:string;
  currency:string;
  template:"Grid"|"Ledger"|"Minimal";
  items:InvoiceLine[];
  notes:string;
  payment:string;
  merchantUpi?:boolean;
  coupon?:string;
  couponPercent?:number;
};
export type Entry = {
  id:string;
  date:string;
  amount:number;
  method:Method;
  ref:string;
  note:string;
  actor:string;
  voided?:{reason:string;actor:string;at:string};
};
export type Expense = Entry & {category:typeof categories[number];vendor:string};
export type Bill = {
  token?:string;
  paid_at?:string|null;
  id:string;
  reference:string;
  version:number;
  document:BillDoc;
  total:number;
  receipts?:Entry[];
  collected?:number;
  gatewayActive?:boolean;
  quotation?:string;
};
export type Quote = {
  id:string;
  reference:string;
  document:BillDoc;
  total:number;
  status:"Open"|"Accepted"|"Declined"|"Converted";
  invoice?:string;
};
export type FinancialBill = Pick<Bill,"id"|"reference"|"paid_at"|"total"|"receipts"|"collected"> & {
  document:Pick<BillDoc,"customer"|"date"|"due"|"address"|"currency">;
};
export type Register = { quotes:Quote[]; expenses:Expense[]; archive:FinancialBill[] };
export const businessDate = (date = new Date()) =>
  new Date(date.getTime()+19800000).toISOString().slice(0,10);
export const plusDays = (iso:string,days:number) =>
  new Date(Date.parse(iso+"T00:00:00Z")+days*86400000).toISOString().slice(0,10);
export const inr = (value:number) => new Intl.NumberFormat("en-IN",{
  style:"currency",currency:"INR",minimumFractionDigits:2,
}).format(value/100);
export const collected = (b:FinancialBill) => b.paid_at ? b.total : b.collected || 0;
export const balance = (b:FinancialBill) => Math.max(0,b.total-collected(b));
export function overdueDays(b:FinancialBill, today:string){
  if(!balance(b)) return 0;
  return Math.max(0,Math.round((Date.parse(today)-Date.parse(b.document.due))/86400000))||0;
}
export function status(b:FinancialBill, today:string){
  if(!b.total) return "No payment due";
  if(!balance(b)) return "Paid";
  if(overdueDays(b,today)) return "Overdue";
  return collected(b) ? "Part paid" : b.document.due===today ? "Due today" : "Unpaid";
}
export const quoteStatus=(q:Quote,today:string)=>
  (q.status==="Open"||q.status==="Accepted")&&q.document.due<today?"Expired":q.status;

// Preserve verified settlements on old invoices that predate the receipt ledger.
export function cashbook(bills:FinancialBill[],expenses:Expense[],from:string,to:string){
  const rows = bills.flatMap(b=>{
    const entries:(Pick<Entry,"date"|"amount"|"ref"> & {method:string})[]=b.receipts?.length
      ? b.receipts.filter(e=>!e.voided)
      : b.paid_at && b.total ? [{date:businessDate(new Date(b.paid_at)),amount:b.total,ref:"",method:"Online / previous"}] : [];
    return entries.map(e=>({date:e.date,party:b.document.customer,description:b.reference,
      method:e.method,ref:e.ref,received:e.amount,spent:0}));
  });
  for(const e of expenses) if(!e.voided) rows.push({date:e.date,party:e.vendor,
    description:e.category,method:e.method,ref:e.ref,received:0,spent:e.amount});
  return rows.filter(r=>r.date>=from && r.date<=to).sort((a,b)=>b.date.localeCompare(a.date));
}
