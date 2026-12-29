import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { audit, query, transaction, type Query } from "./db";
import {
  amount, calculate, fields, quantities, work, maxRate, maxUnits, maxExtras,
  type Publication, type RateState, type Need,
} from "../shared/planFinder";

// Reserved, unique plans key. Never a selectable plan or a business contract.
const key = { name: "__feature_pricing_v1" };
const count = z.number().int().min(0).max(maxUnits);
const price = z.number().int().min(0).max(maxRate);
const unit = z.object({ price, included:count }).strict();
const clean = z.string().trim().regex(/^[^\r\n\t]*$/);
const card = z.object({
  base: price,
  discountBps: z.number().int().min(0).max(10000),
  fees: z.object({events:price, retail:price, commerce:price}).strict(),
  units: z.object({staff:unit,branches:unit,events:unit,tickets:unit,products:unit,invoices:unit}).strict(),
  extras: z.array(z.object({
    id:z.string().uuid(), name:clean.min(1).max(60), unit:clean.max(30), price, included:count.optional(),
  }).strict().refine(x=>!!x.unit || !x.included, "Only quantity-based features can include units.")).max(maxExtras),
}).strict().refine(r=>{
  const names = ["Base fee",...Object.values(work),...Object.values(quantities),...r.extras.map(x=>x.name)];
  return new Set(names.map(n=>n.toLowerCase())).size===names.length &&
    new Set(r.extras.map(x=>x.id)).size===r.extras.length;
}, "Choose distinct feature names.");
const revision = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER-1);
const update = z.discriminatedUnion("action", [
  z.object({action:z.literal("draft"),revision,rates:card}).strict(),
  z.object({action:z.literal("publish"),revision,rates:card}).strict(),
  z.object({action:z.literal("pause"),revision}).strict(),
]);
async function read(q:Query): Promise<RateState> {
  const [row]=await q.find<RateState>("plans",key,{},"revision draft published");
  return row || { revision:0, draft:null, published:null };
}
async function live(q:Query):Promise<Publication|null> {
  const [row]=await q.find<{published?:Publication}>("plans",key,{},"published");
  return row?.published || null;
}
export async function publicRates(_req:Request,res:Response) {
  res.json({published:await live(query)});
}

// Mounted only after the platform owner permission check.
export const rateEditor = Router();
rateEditor.get("/feature-pricing",async (_req,res)=>res.json(await read(query)));
rateEditor.post("/feature-pricing",async (req,res)=>{
  const input=update.parse(req.body);
  const actor=res.locals.user;
  const state=await transaction(null,async q=>{
    const old=await read(q);
    if (input.revision!==old.revision) return null;
    const next:RateState={...old,revision:old.revision+1};
    if (input.action==="pause") next.published=null;
    else {
      next.draft=input.rates;
      if (input.action==="publish") next.published={version:next.revision,rates:input.rates};
    }
    if (!old.revision) await q.insert("plans",{...key,...next});
    else if (!(await q.change("plans",{...key,revision:old.revision},{$set:next})).length) return null;
    await audit(q,actor.tenant_id,actor.id,"pricing."+input.action,String(next.revision));
    return next;
  });
  if (!state) return res.status(409).json({error:"Another owner saved changes. Reload before saving again."});
  res.json(state);
});

const request = z.object({
  email: z.string().trim().email().max(250),
  business: clean.min(1).max(100),
  notes: z.string().trim().max(600),
  services: z.array(z.enum(["events","retail","commerce"])).min(1).max(3),
  counts: z.object({staff:count.min(1), branches:count, events:count, tickets:count, products:count, invoices:count}).strict(),
  period: z.enum(["monthly","yearly"]),
  extras: z.array(z.object({id:z.string().uuid(),count:count.min(1)}).strict()).max(maxExtras).default([]),
  version:revision.default(0),
});
export async function saveQuote(req:Request,res:Response) {
  const {email,business,notes,version,...selection}=request.parse(req.body);
  const need:Need=selection;
  if(new Set(need.services).size!==need.services.length)throw Error("Duplicate service");
  const result=await transaction(null,async q=>{
    const current=await live(q);
    if ((current?.version??0)!==version) return null;
    if (!current && need.extras.length) throw Error("Add-ons unavailable. Check the current rates.");
    const quote=current?calculate(current.rates,need):null;
    const message=[
      "Custom pricing request · "+business,
      need.period==="yearly"?"Yearly billing":"Monthly billing",
      ...(quote && current ? [
        "Rates v"+version+" · Monthly breakdown",
        ...quote.lines.map(l=>l.name+" · "+(l.included?l.quantity+" selected · "+l.included+" included · ":"")+Math.max(0,l.quantity-l.included)+
          " × "+amount(l.price)+" = "+amount(l.total)),
        "Monthly subtotal "+amount(quote.monthly),
        ...(need.period==="yearly"?["Yearly discount "+current.rates.discountBps/100+"% · "+amount(quote.saving)]:[]),
        "Estimate "+amount(quote.total)+(need.period==="yearly"?" per year":" per month"),
      ] : [
        need.services.map(k=>work[k]).join(", "),
        fields.filter(k=>need.counts[k]>0).map(k=>quantities[k]+" "+need.counts[k]).join(" · "),
        "Individual quote needed",
      ]),
      notes && "Customer notes · "+notes,
    ].filter(Boolean).join("\n");
    await q.insert("notifications",{
      email,message,created_at:new Date(),
      quote:{business,version,need,breakdown:quote,discountBps:current?.rates.discountBps??null},
    });
    return {ok:true,version,estimate:quote};
  });
  if(!result)return res.status(409).json({error:"Rates changed. Review the updated prices and submit again."});
  res.json(result);
}
