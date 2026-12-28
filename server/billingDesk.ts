import { Router } from "express";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { audit, transaction, type Query } from "./db";
import { invoiceNumber } from "./invoices";
import { document, priceDocument } from "./billDocument";
import { allow } from "./operations";
import type { User } from "../shared/model";
import { businessDate, categories, methods, plusDays, quoteStatus, type Entry, type Quote } from "../shared/billing";

const id=z.string().uuid();
const reason=z.string().trim().min(3).max(180);
const entry=z.object({
  id, date:z.string().date(), method:z.enum(methods),
  amount:z.number().int().positive().max(2147483647),
  ref:z.string().trim().max(80).regex(/^[^\n\r\t]*$/),
  note:z.string().trim().max(250),
});
const expense=entry.extend({category:z.enum(categories),vendor:z.string().trim().min(1).max(140)}).strict();
const receipt=entry.extend({bill:id,version:z.number().int().positive()}).strict();
const scope=(user:User)=>(user.department||"all")==="all"?{}:{department:user.department};
function checkEntry(e:z.infer<typeof entry>) {
  if(e.date>businessDate()) throw Error("Future payments cannot be recorded");
  if(e.method!=="Cash" && !e.ref) throw Error("Enter the verified payment reference");
}

// Each finance operation has a reserved, non-UUID key. The existing tenant/id
// unique index serializes retries independently of POS and native operation IDs.
async function post(q:Query,u:User,kind:string,key:string,input:unknown,value:object) {
  const match={tenant_id:u.tenant_id,id:"billing/"+kind+"/"+key};
  const payload=JSON.stringify(input);
  const inserted=await q.insertOnce("operations",match,{
    actor:u.id,kind:"billing."+kind,department:u.department||"all",payload,
    created_at:new Date(),result:value,
  });
  if(inserted.length) return true;
  const [prior]=await q.find("operations",{...match,...scope(u)});
  if(prior?.actor!==u.id||prior.payload!==payload)
    throw Error("This reference has already been recorded");
  return false;
}
async function record(q:Query,u:User,kind:"quote"|"expense",key:string) {
  const match={id:"billing/"+kind+"/"+key,kind:"billing."+kind,...scope(u)};
  const [row]=await q.find("operations",match);
  if(!row) throw Error("Record unavailable");
  return {match,result:row.result,department:row.department};
}
export function billingDesk(){
  const r=Router();
  // studioRoutes has already checked the authenticated business role.
  r.get("/register",async(_req,res)=>{
    const {user,tenant}=res.locals;
    res.json(await transaction(tenant.id,async q=>{
      const read=async(kind:"quote"|"expense")=>{
        const prefix="billing/"+kind;
        const rows=await q.find("operations",{...scope(user),kind:"billing."+kind,
          id:{$gte:prefix+"/",$lt:prefix+"0"}},{created_at:-1},"result");
        return rows.map(v=>v.result);
      };
      const quotes=await read("quote");
      const expenses=user.role==="owner"?await read("expense"):[];
      const archive=await q.find("bill_archive",{...scope(user),paid_at:{$ne:null}},
        {paid_at:-1},"id reference paid_at total collected receipts document.customer document.address document.date document.due document.currency");
      return {quotes,expenses,archive};
    }));
  });
  r.post("/quotes",async(req,res)=>{
    const {user,tenant}=res.locals;
    const a=z.object({id,document}).strict().parse(req.body);
    const doc={...a.document,title:"Quotation",payment:"",merchantUpi:false};
    const total=priceDocument(doc,tenant);
    if(doc.due<businessDate()) throw Error("Choose a valid quotation expiry date");
    const quote:Quote={id:a.id,reference:"QT-"+a.id.replaceAll("-","").slice(0,12).toUpperCase(),
      total,document:doc,status:"Open"};
    await transaction(tenant.id,async q=>{
      if(await post(q,user,"quote",a.id,a,quote))
        await audit(q,tenant.id,user.id,"quotation.created",a.id);
    });
    res.json({ok:true});
  });
  r.post("/quote-action",async(req,res)=>{
    const {user,tenant}=res.locals;
    const a=z.object({id,action:z.enum(["accept","decline","convert"]),terms:z.number().int().min(0).max(365).default(0)}).strict().parse(req.body);
    const result=await transaction(tenant.id,async q=>{
      const {match,result,department}=await record(q,user,"quote",a.id);
      const quote:Quote=result;
      const today=businessDate();
      if(quote.status==="Converted"&&a.action==="convert") return {invoice:quote.invoice};
      if(quoteStatus(quote,today)==="Expired") throw Error("Quotation expired. Create a revised quotation.");
      const next={...quote};
      if(a.action==="convert"){
        if(quote.status!=="Accepted") throw Error("Confirm acceptance before invoicing");
        const doc={...quote.document,title:"Invoice",date:today,due:plusDays(today,a.terms)};
        // Honour the frozen discounts that the customer accepted.
        next.invoice=await invoiceNumber(q,tenant.id);
        next.status="Converted";
        await q.insert("bills",{tenant_id:tenant.id,id:randomUUID(),reference:next.invoice,
          quotation:quote.reference,version:1,document:doc,total:quote.total,department:department||"all"});
      }else{
        if(quote.status!=="Open") throw Error("The quotation is already closed");
        next.status=a.action==="accept"?"Accepted":"Declined";
      }
      const changed=await q.change("operations",{...match,"result.status":quote.status},{$set:{result:next}});
      if(!changed.length) throw Error("Quotation changed. Refresh the register.");
      await audit(q,tenant.id,user.id,"quotation."+a.action,quote.id);
      return {invoice:next.invoice};
    });
    res.json(result);
  });
  r.post("/expenses",async(req,res)=>{
    const {user,tenant}=res.locals;
    allow(user,["owner"]);
    const a=expense.parse(req.body);
    checkEntry(a);
    await transaction(tenant.id,async q=>{
      if(await post(q,user,"expense",a.id,a,{...a,actor:user.name}))
        await audit(q,tenant.id,user.id,"expense.created",a.id);
    });
    res.json({ok:true});
  });
  r.post("/void-expense",async(req,res)=>{
    const {user,tenant}=res.locals;
    allow(user,["owner"]);
    const a=z.object({id,reason}).strict().parse(req.body);
    await transaction(tenant.id,async q=>{
      const {match,result}=await record(q,user,"expense",a.id);
      if(result.voided) throw Error("Expense already voided");
      const voided={reason:a.reason,actor:user.name,at:new Date().toISOString()};
      await q.change("operations",match,{$set:{result:{...result,voided}}});
      await audit(q,tenant.id,user.id,"expense.void",a.id);
    });
    res.json({ok:true});
  });
  r.post("/receipts",async(req,res)=>{
    const {user,tenant}=res.locals;
    const a=receipt.parse(req.body);
    checkEntry(a);
    await transaction(tenant.id,async q=>{
      const {bill,version,...fields}=a;
      if(!await post(q,user,"receipt",a.id,a,{bill}))return;
      const match={id:bill,version,...scope(user),paid_at:null,gateway_id:null,gateway_pending:null};
      const [b]=await q.find("bills",match);
      if(!b) throw Error("Invoice changed, settled or awaiting online payment. Refresh to check.");
      if(b.document.currency!=="INR"||a.date<b.document.date)throw Error("Check currency and receipt date");
      const collected=(b.collected||0)+a.amount;
      if(collected>b.total) throw Error("Payment exceeds the balance due");
      if((b.receipts?.length||0)>=500) throw Error("Receipt history limit reached");
      if(a.method!=="Cash"){
        const key=a.method+"/"+a.ref.replace(/\s/g,"").toUpperCase();
        if(!await post(q,user,"reference",key,{bill,id:a.id},{bill}))throw Error("Duplicate reference");
      }
      const receipts=[...(b.receipts||[]),{...fields,actor:user.name}];
      const changed=await q.change("bills",match,{$set:{receipts,collected,
        paid_at:collected===b.total?new Date():null,updated_at:new Date()},$inc:{version:1}});
      if(!changed.length) throw Error("Refresh before recording a payment");
      await audit(q,tenant.id,user.id,"bill.receipt",bill+"/"+a.id);
    });
    res.json({ok:true});
  });
  r.post("/void-receipt",async(req,res)=>{
    const {user,tenant}=res.locals;
    allow(user,["owner"]);
    const a=z.object({id,bill:id,version:z.number().int().positive(),reason}).strict().parse(req.body);
    await transaction(tenant.id,async q=>{
      const match={id:a.bill,version:a.version,...scope(user),gateway_id:null,gateway_pending:null};
      const [b]=await q.find("bills",match);
      const receipts:Entry[]=b?.receipts||[];
      const original=receipts.find(e=>e.id===a.id);
      if(!original||original.voided)throw Error("Receipt unavailable. Refresh the register.");
      const voided={reason:a.reason,actor:user.name,at:new Date().toISOString()};
      const remaining=receipts.map(e=>e.id===a.id?{...e,voided}:e);
      const collected=remaining.reduce((n,e)=>n+(e.voided?0:e.amount),0);
      const changed=await q.change("bills",match,{$set:{receipts:remaining,collected,paid_at:null,updated_at:new Date()},$inc:{version:1}});
      if(!changed.length)throw Error("Invoice changed");
      await audit(q,tenant.id,user.id,"bill.receipt.void",a.bill+"/"+a.id);
    });
    res.json({ok:true});
  });
  return r;
}
