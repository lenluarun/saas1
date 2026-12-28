import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowUpRight, Copy, Download, FilePlus2, Plus, Printer, RefreshCw, Search } from "lucide-react";
import { api, loadApi } from "../offline";
import { csv, Head, useWS } from "../ui";
import { balance, businessDate, collected, inr, overdueDays, quoteStatus, status,
  type Bill, type BillDoc, type Register, type Quote } from "../../shared/billing";
import { BookEntry, History, Reports, Totals, type Run } from "./RegisterReports";
import "./billing-desk.css";

type Props={
  tab:string;
  select:(name:string)=>void;
  edit:(bill?:Bill,quote?:boolean,copy?:BillDoc)=>void;
  printQuote:(q:Quote)=>ReactNode;
};
const empty:Register={quotes:[],expenses:[],archive:[]};
const matches=(v:string,query:string)=>v.toLowerCase().includes(query.trim().toLowerCase());
export function BillingDesk({tab,select,edit,printQuote}:Props){
  const {d,notice}=useWS();
  const owner=d.user.role==="owner";
  const support=d.user.id==="support";
  const [bills,list]=useState<Bill[]>([]);
  const [register,set]=useState<Register>(empty);
  const [busy,wait]=useState(false);
  const [loaded,ready]=useState(false);
  const [registerError,unavailable]=useState(false);
  const [err,error]=useState("");
  const [filter,show]=useState("All");
  const [search,find]=useState("");
  const [selected,pick]=useState("");
  const [terms,days]=useState(14);
  const [reminder,copy]=useState("");
  const version=useRef(0);
  const writing=useRef(false);
  const today=businessDate();
  const refresh=async()=>{
    const n=++version.current;
    const registers=support?Promise.resolve(empty):loadApi("/studio/register",20000).catch(()=>null);
    const invoices=await loadApi("/studio/bills",20000);
    if(n!==version.current)return;
    list(invoices);
    if(tab==="Invoices")ready(true);
    const records=await registers;
    if(n!==version.current)return;
    unavailable(!records);
    set(records||empty);ready(true);
  };
  const load=async()=>{
    if(writing.current)return;
    wait(true);error("");copy("");
    try{await refresh()}catch(e:any){error(e.message)}
    finally{wait(false)}
  };
  useEffect(()=>{void load();return ()=>{version.current++}},[]);
  const run:Run=async(path,body,message)=>{
    if(writing.current||busy)return false;
    writing.current=true;
    wait(true);error("");copy("");
    try{
      const result=await api("/studio/"+path,body);
      notice(result.invoice?"Created "+result.invoice:message);
      try{await refresh()}catch{ready(false);error("Saved. Refresh the register to load current balances.")}
      if(result.invoice){jump("Invoices");find(result.invoice)}
      return true;
    }catch(e:any){error(e.message);return false}
    finally{writing.current=false;wait(false)}
  };
  function jump(name:string){
    select(name);show("All");find("");pick("");error("");copy("");days(14);
  }
  const b=bills.find(b=>b.id===selected);
  const q=register.quotes.find(q=>q.id===selected);
  const isQuotes=tab==="Quotations";
  const liveIds=new Set(bills.map(v=>v.id));
  const amountDue=bills.reduce((n,b)=>n+balance(b),0);
  const overdue=bills.reduce((n,b)=>n+(overdueDays(b,today)?balance(b):0),0);
  const rows=bills.filter(b=>{
    if(!matches([b.reference,b.document.customer,b.document.address,b.quotation].join(" "),search))return false;
    if(filter==="Open")return !!balance(b);
    if(filter==="Part paid")return !!balance(b)&&!!collected(b);
    return filter==="All"||status(b,today)===filter;
  });
  const quotes=register.quotes.filter(q=>
    matches([q.reference,q.document.customer,q.invoice].join(" "),search)&&
    (filter==="All"||quoteStatus(q,today)===filter));
  const page=useRef(0);
  const [limit,more]=useState(30);
  function choose(id:string){
    page.current=window.scrollY;pick(id);error("");copy("");days(14);window.scrollTo(0,0);
  }
  const tools=<div className="ledger-filters noprint">
    <label><Search size={16}/><input aria-label="Search billing records" type="search" placeholder="Customer or reference" value={search} onChange={e=>{find(e.target.value);more(30)}}/></label>
    <select aria-label="Filter by status" value={filter} onChange={e=>{show(e.target.value);more(30)}}>
      {(isQuotes?["All","Open","Accepted","Converted","Declined","Expired"]:["All","Open","Unpaid","Due today","Part paid","Overdue","Paid","No payment due"])
        .map(k=><option key={k} value={k}>{k==="All"?"All statuses":k}</option>)}
    </select>
    {!isQuotes&&!support&&<button className="btn mini" onClick={()=>csv("invoices-"+today+".csv",[
      ["Reference","Customer","Issued","Due","Status","Amount INR","Received INR","Balance INR"],
      ...rows.map(v=>[v.reference,v.document.customer,v.document.date,v.document.due,status(v,today),v.total/100,collected(v)/100,balance(v)/100])
    ])}><Download size={15}/> CSV</button>}
  </div>;
  return <>
    <Head title="Bill generator" sub="Prepare quotations, issue invoices and track collections.">
      <button className="btn" disabled={busy} onClick={()=>void load()}><RefreshCw size={15}/> Refresh</button>
      {!support&&<><button className="btn" disabled={busy||registerError} onClick={()=>edit(undefined,true)}><FilePlus2 size={16}/>New quotation</button>
      <button className="btn primary" disabled={busy} onClick={()=>{select("Invoices");edit()}}><Plus size={16}/>New bill</button></>}
    </Head>
    <div className="ledger">
      {!support&&<nav className="ledger-tabs noprint" aria-label="Billing tools">
        {["Invoices","Quotations","Statements",...(owner?["Expenses","Cashbook"]:[])].map(k=>
          <button key={k} disabled={busy} aria-current={k===tab?"page":undefined} onClick={()=>jump(k)}>{k}</button>)}
      </nav>}
      {err&&<p role="alert" className="error ledger-error">{err}</p>}
      {registerError&&<p role="alert" className="error">Additional billing records are unavailable. Refresh to retry. Your saved invoices are still available.</p>}
      {!loaded ? <p role="status">{busy?"Loading billing records…":"Refresh to load billing records."}</p>:
      registerError && tab!=="Invoices"?<button className="btn" onClick={()=>jump("Invoices")}>Back to invoices</button>:
      selected&&(b||q)?<>
        <button className="btn mini noprint" disabled={busy} onClick={()=>{pick("");error("");copy("");requestAnimationFrame(()=>window.scrollTo(0,page.current))}}><ArrowLeft size={14}/>Back to {tab.toLowerCase()}</button>
        {b&&<div className="ledger-columns">
          <section className="card pad">
            <div className="ledger-head"><h2>{b.reference}</h2><span className="ledger-state" data-state={status(b,today)}>{status(b,today)}</span></div>
            <h3>{b.document.customer}</h3><p>{b.document.address}</p>
            <p>Issued {b.document.date} · Due {b.document.due}{b.quotation?" · "+b.quotation:""}</p>
            <div className="ledger-due"><small>Balance due</small><strong>{inr(balance(b))}</strong>
              <small>{inr(collected(b))} received of {inr(b.total)}</small>
              <progress aria-label="Collected" max={b.total||1} value={collected(b)}/></div>
            <div className="ledger-actions">
              <a className="btn mini" href={"/bill/"+b.token} target="_blank" rel="noreferrer">Digital bill <ArrowUpRight size={14}/></a>
              {!support&&!b.paid_at&&!b.gatewayActive&&!b.receipts?.length&&<button className="btn mini" disabled={busy} onClick={()=>edit(b)}>Edit bill</button>}
              {!support&&<button className="btn mini" onClick={()=>edit(undefined,false,b.document)}><Copy size={14}/> Duplicate bill</button>}
              {!!balance(b)&&!support&&<button className="btn mini" onClick={async()=>{
                const msg="Hello "+b.document.customer+", the outstanding balance on "+b.reference+" from "+d.tenant.name+" is "+inr(balance(b))+". Due "+b.document.due+". View your invoice at "+location.origin+"/bill/"+b.token;
                copy(msg);
                try{await navigator.clipboard.writeText(msg);notice("Reminder copied")}catch{notice("Select and copy the reminder below")}
              }}>Copy reminder</button>}
            </div>
            {reminder&&<label>Reminder draft<textarea rows={5} readOnly value={reminder} onFocus={e=>e.target.select()}/></label>}
            <h3>Payment history</h3>
            {b.paid_at&&!b.receipts?.length?<p>Payment confirmed · {businessDate(new Date(b.paid_at))}</p>:
              <History bill={b} entries={b.receipts||[]} run={run} busy={busy}/>}
          </section>
          <section className="card pad">
            {support?<p>Read-only support session.</p>:!balance(b)?<h3>No balance outstanding</h3>:b.gatewayActive?
              <p>Online checkout is in progress. Open the digital bill to check settlement, then refresh.</p>:
              b.document.date>today?<p>Payments can be recorded from the invoice date.</p>:
              <BookEntry key={b.version} bill={b} busy={busy} run={run}/>}
            {err&&<p className="error">{err}</p>}
          </section>
        </div>}
        {q&&<div className="ledger-columns ledger-quote">
          <section className="card pad noprint"><h2>{q.reference}</h2>
            <p>{quoteStatus(q,today)} · Valid until {q.document.due}</p>
            <div className="ledger-actions">
              <button className="btn" onClick={()=>print()}><Printer size={15}/>Print quotation</button>
              <button className="btn" onClick={()=>edit(undefined,true,q.document)}>Copy to new quote</button>
            </div>
            {quoteStatus(q,today)==="Open"&&<>
              <p>Record the customer’s decision. Acceptance keeps the quoted prices and discounts.</p>
              <div className="ledger-actions">
                <button className="btn primary" disabled={busy} onClick={()=>{if(confirm("Has the customer accepted this quotation?"))void run("quote-action",{id:q.id,action:"accept"},"Quotation accepted")}}>Mark accepted</button>
                <button className="btn" disabled={busy} onClick={()=>{if(confirm("Mark this quotation as declined?"))void run("quote-action",{id:q.id,action:"decline"},"Quotation declined")}}>Decline</button>
              </div>
            </>}
            {quoteStatus(q,today)==="Accepted"&&<>
              <label>Invoice payment terms<select value={terms} onChange={e=>days(Number(e.target.value))}>
                {[0,7,14,30,60,90].map(v=><option key={v} value={v}>{v?v+" days":"Due immediately"}</option>)}</select></label>
              <button className="btn primary" disabled={busy} onClick={()=>{if(confirm("Issue an invoice for "+inr(q.total)+"?"))void run("quote-action",{id:q.id,action:"convert",terms},"Invoice issued")}}>Convert to invoice</button>
            </>}
            {q.invoice&&<p>Converted to {q.invoice}</p>}
          </section>
          <div>{printQuote(q)}</div>
        </div>}
      </>:tab==="Invoices"?<>
        <Totals items={[["Outstanding",amountDue],["Overdue",overdue],["Due today",bills.reduce((n,b)=>n+(b.document.due===today?balance(b):0),0)]]}/>
        <section className="card ledger-list">
          <div className="ledger-head"><h2>Saved bills <small>{rows.length}</small></h2>{tools}</div>
          {rows.slice(0,limit).map(v=>{
            const due=balance(v);
            return <article key={v.id}>
              <div><b>{v.document.customer}</b><small>{v.reference} · {v.document.date}</small>
                <a href={"/bill/"+v.token} target="_blank" rel="noreferrer">Digital bill ↗</a></div>
              <div><span className="ledger-state" data-state={status(v,today)}>{status(v,today)}</span>
                <small>{overdueDays(v,today)?overdueDays(v,today)+" days late":"Due "+v.document.due}</small></div>
              <div><strong>{inr(due)}</strong><small>of {inr(v.total)}</small></div>
              <div className="ledger-actions">
                {!support&&!v.paid_at&&!v.gatewayActive&&!v.receipts?.length&&<button className="btn mini" onClick={()=>edit(v)}>Edit bill</button>}
                <button className="btn mini" onClick={()=>choose(v.id)}>{due&&!support&&!v.gatewayActive?"Payments":"Details"} <ArrowUpRight size={14}/></button>
              </div>
            </article>
          })}
          {!rows.length&&<p className="ledger-empty">{bills.length?"No invoices match these filters.":"Create your first bill to start tracking payments."}</p>}
          {rows.length>limit&&<button className="btn" onClick={()=>more(n=>n+30)}>Show more</button>}
        </section>
      </>:isQuotes?<section className="card ledger-list">
        <div className="ledger-head"><h2>Quotations <small>{quotes.length}</small></h2>{tools}</div>
        {quotes.slice(0,limit).map(v=><article key={v.id}>
          <div><b>{v.document.customer}</b><small>{v.reference}</small></div>
          <div><span className="ledger-state" data-state={quoteStatus(v,today)}>{quoteStatus(v,today)}</span><small>Until {v.document.due}</small></div>
          <strong>{inr(v.total)}</strong><button className="btn mini" onClick={()=>choose(v.id)}>View quotation</button>
        </article>)}
        {!quotes.length&&<p className="ledger-empty">{register.quotes.length?"No quotations match these filters.":"Prepare a quotation and convert it once the customer accepts."}</p>}
        {quotes.length>limit&&<button className="btn" onClick={()=>more(n=>n+30)}>Show more</button>}
      </section>:<Reports key={tab} tab={tab} bills={[...bills,...register.archive.filter(a=>!liveIds.has(a.id))]} expenses={register.expenses} busy={busy} run={run}/>}
    </div>
  </>
}
