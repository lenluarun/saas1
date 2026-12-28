import { useState } from "react";
import { Download, Printer, Plus, X } from "lucide-react";
import { csv, useWS } from "../ui";
import {
  balance, collected, businessDate, cashbook, categories, methods, inr, overdueDays, plusDays,
  type Bill, type FinancialBill, type Entry, type Expense,
} from "../../shared/billing";

export type Run=(path:string,data:object,message:string)=>Promise<boolean>;
export function Totals({items}:{items:[string,number][]}){
  return <div className="ledger-totals">{items.map(([title,value])=>
    <div key={title}><span>{title}</span><strong>{inr(value)}</strong></div>)}</div>
}
export function Export({name,rows}:{name:string;rows:(string|number)[][]}){
  return <div className="ledger-actions noprint">
    <button className="btn mini" onClick={()=>csv(name+".csv",rows)}>
      <Download size={15}/> Export CSV</button>
    <button className="btn mini" onClick={()=>print()}><Printer size={15}/> Print / PDF</button>
  </div>
}
export function BookEntry({bill,run,busy}:{bill?:Bill;run:Run;busy:boolean}){
  const [id,renew]=useState(()=>crypto.randomUUID());
  const [method,setMethod]=useState<string>("Cash");
  const today=businessDate();
  const due=bill?balance(bill):2147483647;
  return <form key={id} className="form ledger-entry noprint" onSubmit={async e=>{
    e.preventDefault();
    const data=Object.fromEntries(new FormData(e.currentTarget));
    const amount=Math.round(Number(data.amount)*100);
    const payload={...data,id,amount,...(bill?{bill:bill.id,version:bill.version}:{})};
    if(!confirm(bill?"Confirm you received "+inr(amount)+" for "+bill.reference+"? This records a payment already collected.":"Record "+inr(amount)+" as a paid expense?"))return;
    if(await run(bill?"receipts":"expenses",payload,bill?"Receipt recorded":"Expense recorded")){
      renew(crypto.randomUUID());setMethod("Cash");
    }
  }}>
    <h3>{bill?"Record payment":"New expense"}</h3>
    <p>{bill?"Enter money you have verified as received. This will lock the invoice and disable online checkout for it.":"Record costs already paid by this business. These entries appear in the cashbook."}</p>
    <div className="ledger-fields">
      {!bill && <>
        <label>Paid to<input name="vendor" required maxLength={140}/></label>
        <label>Category<select name="category">{categories.map(c=><option key={c}>{c}</option>)}</select></label>
      </>}
      <label>{bill?"Received on":"Paid on"}<input name="date" type="date" defaultValue={today} required min={bill?.document.date} max={today}/></label>
      <label>Amount (₹)<input type="number" inputMode="decimal" min=".01" max={due/100} step=".01" name="amount" defaultValue={bill?(due/100).toFixed(2):undefined} required/></label>
      <label>Payment method<select name="method" value={method} onChange={e=>setMethod(e.target.value)}>
        {methods.map(m=><option key={m}>{m}</option>)}</select></label>
      <label>Payment reference{method==="Cash"?" (optional)":""}<input name="ref" maxLength={80} required={method!=="Cash"} placeholder={method==="Cash"?"Voucher number":"Bank or transaction ID"}/></label>
      <label>Internal note<input name="note" maxLength={250} placeholder="Optional"/></label>
    </div>
    <button className="btn primary" disabled={busy}><Plus size={16}/>{bill?"Save receipt":"Save expense"}</button>
  </form>
}
export function History({entries,bill,busy,run}:{entries:Entry[];bill?:Bill;busy:boolean;run:Run}){
  const {d}=useWS();
  const [chosen,pick]=useState("");
  const selected=entries.find(e=>e.id===chosen);
  if(!entries.length)return <p className="ledger-empty">{bill?"No manual payments recorded.":"No expenses for this period."}</p>;
  return <>
    {selected && bill && <section className="printarea ledger-slip">
      <div className="ledger-head"><h3>{d.tenant.name} · Payment receipt</h3><button className="btn mini noprint" onClick={()=>pick("")}><X size={14}/> Close</button></div>
      <p>{bill.document.customer} · {bill.reference}</p>
      <strong>{selected.voided?"VOID · ":""}{inr(selected.amount)} · {selected.method}</strong>
      <p>Received {selected.date} · Receipt {selected.id}</p>
      <button className="btn noprint" onClick={()=>print()}><Printer size={15}/> Print receipt</button>
    </section>}
    <div className="ledger-log">
      {entries.map(e=><article key={e.id}>
        <div><b>{bill?e.method:(e as Expense).vendor}</b>
          <small>{e.date} · {bill?"Recorded by "+e.actor:(e as Expense).category+" · "+e.method+" · "+e.actor}</small>
          {e.ref&&<small>Reference · {e.ref}</small>}{e.note&&<small>{e.note}</small>}
          {e.voided&&<small>Voided by {e.voided.actor} · {e.voided.reason}</small>}
        </div>
        <div className="ledger-actions"><strong>{e.voided?<s>{inr(e.amount)}</s>:inr(e.amount)}</strong>
          {bill && <button className="btn mini" onClick={()=>pick(e.id)}>Receipt</button>}
          {!e.voided&&d.user.role==="owner"&&<button className="btn mini" disabled={busy} onClick={()=>{
            const reason=prompt("Why are you voiding this entry? The record stays in history. No money is transferred or refunded.");
            if(reason===null)return;
            void run(bill?"void-receipt":"void-expense",{id:e.id,reason,...(bill?{bill:bill.id,version:bill.version}:{})},"Entry voided");
          }}>Void</button>}
        </div>
      </article>)}
    </div>
  </>
}
export function Reports({bills,expenses,tab,busy,run}:{
  bills:FinancialBill[];expenses:Expense[];tab:string;busy:boolean;run:Run;
}){
  const {d}=useWS();
  const today=businessDate();
  const [from,start]=useState(today.slice(0,7)+"-01"),[to,end]=useState(today);
  const [category,filter]=useState("");
  const [client,choose]=useState("");
  const range=<div className="ledger-actions noprint">
    <label>From<input type="date" value={from} max={to} onChange={e=>start(e.target.value)}/></label>
    <label>Through<input type="date" value={to} min={from} max={today} onChange={e=>end(e.target.value)}/></label>
    <button className="btn mini" onClick={()=>{start(today);end(today)}}>Today</button>
    <button className="btn mini" onClick={()=>{start(plusDays(today,-29));end(today)}}>Last 30 days</button>
  </div>;
  const invalid=!from||!to||from>to||to>today;
  if(tab==="Expenses"){
    const shown=expenses.filter(e=>e.date>=from&&e.date<=to&&(!category||e.category===category))
      .sort((a,b)=>b.date.localeCompare(a.date));
    const sum=shown.reduce((n,e)=>n+(e.voided?0:e.amount),0);
    return <div className="ledger-columns">
      <section className="card pad"><BookEntry busy={busy} run={run}/></section>
      <section className="card pad">
        {range}
        <label>Expense category<select value={category} onChange={e=>filter(e.target.value)}>
          <option value="">All categories</option>{categories.map(k=><option key={k}>{k}</option>)}</select></label>
        {invalid?<p role="alert">Choose a valid date range.</p>:<>
          <h3>Expenses · {inr(sum)}</h3>
          <History entries={shown} run={run} busy={busy}/>
        </>}
      </section>
    </div>
  }
  if(tab==="Cashbook"){
    const rows=cashbook(bills,expenses,from,to);
    const received=rows.reduce((n,r)=>n+r.received,0),spent=rows.reduce((n,r)=>n+r.spent,0);
    return <section className="card pad printarea ledger-report">
      <div className="ledger-head"><h2>Cashbook</h2>{range}</div>
      {invalid?<p role="alert">Choose a valid date range.</p>:<>
        <p>{d.tenant.name} · {from} to {to} · Bill generator receipts and paid expenses only. POS and ticket sales are separate.</p>
        <Totals items={[["Received",received],["Expenses",spent],["Net cash flow",received-spent]]}/>
        <div className="ledger-head"><h3>Payment breakdown</h3>
          <Export name={"cashbook-"+from+"-"+to} rows={[
            ["Date","Customer or payee","Invoice or category","Method","Reference","Received INR","Spent INR"],
            ...rows.map(r=>[r.date,r.party,r.description,r.method,r.ref,r.received/100,r.spent/100])
          ]}/>
        </div>
        <div className="ledger-actions ledger-methods">{[...new Set(rows.map(r=>r.method))].map(m=>
          <span key={m}>{m} · {inr(rows.reduce((n,r)=>r.method===m?n+r.received-r.spent:n,0))}</span>)}</div>
        <div className="scrolltable"><table><thead><tr><th>Date</th><th>Customer or payee</th><th>Method</th><th>Received</th><th>Spent</th></tr></thead>
          <tbody>{rows.map((r,i)=><tr key={i}><td>{r.date}</td><td>{r.party}<small>{r.description}</small></td>
            <td>{r.method}<small>{r.ref}</small></td><td>{r.received?inr(r.received):"—"}</td><td>{r.spent?inr(r.spent):"—"}</td></tr>)}</tbody></table></div>
        {!rows.length&&<p className="ledger-empty">No payments or expenses in this period.</p>}
      </>}
    </section>;
  }
  const identity=(b:FinancialBill)=>JSON.stringify([b.document.customer.trim(),b.document.address.trim()]);
  const clients=[...new Map(bills.map(b=>[identity(b),b.document] as const))].sort((a,b)=>a[1].customer.localeCompare(b[1].customer));
  const group=clients.find(([id])=>client===id);
  const rows=bills.filter(b=>group?identity(b)===client:balance(b)>0).sort((a,b)=>a.document.due.localeCompare(b.document.due));
  const sum=(get:(b:FinancialBill)=>number)=>rows.reduce((n,b)=>n+get(b),0);
  return <section className="card pad printarea ledger-report">
    <div className="ledger-head">
      <h2>{group?"Customer statement":"Receivables ageing"}</h2>
      <label className="noprint">Customer statement<select value={client} onChange={e=>choose(e.target.value)}>
        <option value="">All outstanding invoices</option>{clients.map(([key,c])=>
          <option key={key} value={key}>{c.customer}{c.address?" · "+c.address:""}</option>)}</select></label>
    </div>
    <p>{d.tenant.name} · As of {today} · {group?[group[1].customer,group[1].address].filter(Boolean).join(" · "):"All customers"}</p>
    <p className="noprint">Statements group invoices by billing name and address. Check the recipient before sharing.</p>
    <Totals items={[["Invoiced",sum(b=>b.total)],["Received",sum(collected)],["Balance due",sum(balance)]]}/>
    <div className="ledger-head"><h3>Balances by days overdue</h3>
      <Export name={"statement-"+today} rows={[
        ["Invoice","Customer","Issued","Due","Total INR","Received INR","Balance INR","Days overdue"],
        ...rows.map(b=>[b.reference,b.document.customer,b.document.date,b.document.due,b.total/100,collected(b)/100,balance(b)/100,overdueDays(b,today)])]}/>
    </div>
    <div className="ledger-actions ledger-methods">{[[0,0],[1,30],[31,60],[61,90],[91,Infinity]].map(([a,z])=>
      <span key={a}>{a===0?"Current":a===91?"91+":a+"–"+z} · {inr(sum(b=>{
        const days=overdueDays(b,today);
        return days>=a&&days<=z?balance(b):0;
      }))}</span>)}</div>
    <div className="scrolltable"><table><thead><tr><th>Invoice</th><th>Customer</th><th>Due</th><th>Invoiced</th><th>Received</th><th>Balance</th></tr></thead>
      <tbody>{rows.map(b=><tr key={b.id}><td>{b.reference}<small>{b.document.date}</small></td>
        <td>{b.document.customer}</td><td>{b.document.due}{!!overdueDays(b,today)&&<small>{overdueDays(b,today)} days late</small>}</td>
        <td>{inr(b.total)}</td><td>{inr(collected(b))}</td><td><b>{inr(balance(b))}</b></td></tr>)}</tbody></table></div>
    {!rows.length&&<p className="ledger-empty">No outstanding invoices.</p>}
  </section>
}
