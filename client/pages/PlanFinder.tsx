import { useEffect, useRef, useState } from "react";
import { ArrowRight, Check, SlidersHorizontal } from "lucide-react";
import {
  amount, applicable, calculate, fields, maxUnits, quantities, services, work,
  type Field, type Need, type Publication, type Rates, type Service,
} from "../../shared/planFinder";
import { api, loadApi } from "../offline";
import "./finder.css";

function Breakdown({rates,need,quote}:{rates:Rates;need:Need;quote:ReturnType<typeof calculate>}) {
  const yearly=need.period==="yearly";
  return <>
    <div className="finder-result" aria-live="polite">
      <span>Your {yearly?"yearly":"monthly"} estimate</span>
      <strong>{amount(quote.total)} <small>/ {yearly?"year":"month"}</small></strong>
      {quote.saving>0 && <p>{yearly?"You save ":"Switch to yearly to save "}{amount(quote.saving)} per year.</p>}
    </div>
    <div className="price-lines">
      <h3>Monthly breakdown</h3>
      {quote.lines.map((l,i)=><div className="price-row" key={i}>
        <div><b>{l.name}</b>
          <small>{l.included>0 && <>{l.quantity} selected · {l.included} included<br/></>}
            {Math.max(0,l.quantity-l.included)} × {amount(l.price)}</small>
        </div>
        <b>{amount(l.total)}</b>
      </div>)}
      <div className="price-row"><b>Monthly subtotal</b><b>{amount(quote.monthly)}</b></div>
      {yearly && <>
        <div className="price-row"><span>12 months</span><b>{amount(quote.monthly*12)}</b></div>
        {rates.discountBps>0 && <div className="price-row"><span>Yearly discount ({rates.discountBps/100}%)</span><b>−{amount(quote.saving)}</b></div>}
        <div className="price-row"><b>Yearly total</b><b>{amount(quote.yearly)}</b></div>
      </>}
    </div>
  </>;
}

export function PlanFinder({yearly,preview,suggested}:{yearly:boolean;preview?:Rates;suggested?:string}) {
  const [live,setLive]=useState<Publication|null>();
  const [failed,setFailed]=useState(false);
  const [reload,retry]=useState(0);
  const [period,setPeriod]=useState<Need["period"]>(yearly?"yearly":"monthly");
  const [initial]=useState<Service[]>(()=>{
    const service=new URLSearchParams(location.search).get("service");
    return [service==="commerce"||service==="retail"?service:"events"];
  });
  const [values,setValues]=useState<Record<Field,string>>({
    staff:"1",branches:"0",products:"0",invoices:"0",events:"1",tickets:"0",
  });
  const [added,add]=useState<Record<string,string>>({});
  // Follow the landing page's workflow until the visitor edits their quote.
  const [custom,setSelected]=useState<Service[]|null>(null);
  const selected:Service[]=custom??(suggested==="events"||suggested==="retail"||suggested==="commerce"?[suggested]:initial);
  const keepSelection=()=>{if(!custom)setSelected(selected)};
  const [busy,setBusy]=useState(false);
  const [sent,setSent]=useState(false);
  const [error,setError]=useState("");
  const [changed,setChanged]=useState(false);
  const prior=useRef<number | undefined>(undefined);
  useEffect(()=>{
    if (preview || sent || busy) return;
    let current=true, seq=0;
    async function load(){
      const mine=++seq;
      try{
        const {published}=await loadApi("/public/feature-pricing",10000);
        if (!current || mine!==seq) return;
        const version=published?.version??0;
        if (prior.current!=null && prior.current!==version) {
          setChanged(true);
          add({});
        }
        prior.current=version;
        setLive(published);
        setFailed(false);
      }catch{if(current && mine===seq)setFailed(true)}
    }
    const refresh=()=>{if(!document.hidden)void load()};
    void load();
    const timer=setInterval(refresh,15000);
    window.addEventListener("online",refresh);
    document.addEventListener("visibilitychange",refresh);
    return ()=>{
      current=false;
      clearInterval(timer);
      window.removeEventListener("online",refresh);
      document.removeEventListener("visibilitychange",refresh);
    }
  },[preview,sent,busy,reload]);
  const rates=preview||live?.rates;
  const active=fields.filter(k=>applicable(k,selected));
  const counts=Object.fromEntries(fields.map(k=>[k,active.includes(k)?Number(values[k]):0])) as Need["counts"];
  const extras=(rates?.extras||[]).filter(x=>added[x.id]!=null).map(x=>({id:x.id,count:Number(added[x.id])}));
  const need={services:selected,period,counts,extras};
  let validation="";
  let quote:ReturnType<typeof calculate>|undefined;
  if(!selected.length) validation="Select at least one service.";
  else if(active.some(k=>values[k]===""||!Number.isInteger(counts[k])||counts[k]<(k==="staff"?1:0)||counts[k]>maxUnits)
       || extras.some(x=>!Number.isInteger(x.count)||x.count<1||x.count>maxUnits))
    validation="Check your quantities. Use whole numbers and at least one staff member.";
  else if (rates) {
    try{quote=calculate(rates,need)}catch(e:any){validation=e.message}
  }
  const disabled=!!validation || busy || sent || (!preview && (live===undefined||failed||changed));
  const estimate=suggested && quote && !failed && <div className="compact-total">
    {period==="yearly"?"Yearly":"Monthly"} estimate <b>{amount(quote.total)}</b>
  </div>;
  return <section className="finder" aria-label={preview?"Pricing preview":"Custom pricing"}>
    <div className="finder-left">
      <div className="finder-kicker"><SlidersHorizontal size={16}/>{preview?"Private preview":"Custom pricing"}</div>
      <h2>Build your plan</h2>
      <p>Choose features and enter the capacity you need. Each rate is monthly unless you select yearly billing.</p>
      <form id="quote-request" onChangeCapture={keepSelection} onSubmit={async e=>{
        e.preventDefault();
        if(disabled || preview) return;
        keepSelection();
        const form=new FormData(e.currentTarget);
        setError("");setBusy(true);
        try{
          await api("/contact",{type:"quote",...need,version:live?.version??0,
            business:form.get("business"),email:form.get("email"),notes:form.get("notes")});
          setSent(true);
        }catch(e:any){
          setError(e.message);
          if(e.status===409){setFailed(true);retry(x=>x+1)}
        }finally{setBusy(false)}
      }}>
        <fieldset disabled={busy || sent}>
          <legend>Select features</legend>
          <div className="finder-services">
            {services.map(k=><label key={k} className={selected.includes(k)?"chosen":""}>
              <input type="checkbox" aria-label={work[k]} checked={selected.includes(k)}
                onChange={e=>setSelected(e.target.checked?[...selected,k]:selected.filter(x=>x!==k))}/>
              {work[k]}{rates && <b>{amount(rates.fees[k])}</b>}
            </label>)}
          </div>
          <h3>Capacity</h3>
          <div className="finder-fields">
            {active.map(k=><label key={k}>{quantities[k]}
              <input aria-label={quantities[k]} name={k} type="number" inputMode="numeric" min={k==="staff"?1:0} max={maxUnits} step="1" required
                value={values[k]} onFocus={e=>e.currentTarget.select()}
                onChange={e=>setValues({...values,[k]:e.target.value})}/>
              {rates && <small>{rates.units[k].included>0 && <>{rates.units[k].included} included · </>}
                {rates.units[k].price===0?"No extra charge":amount(rates.units[k].price)+" each"}</small>}
            </label>)}
          </div>
          <p>Enter the total quantity, including any allowance. Use zero for anything you don’t need.</p>
          {estimate}
          {!!rates?.extras.length && <><h3>Optional features</h3>
            {rates.extras.map(x=><div key={x.id} className="extra-row">
              <label><input type="checkbox" aria-label={x.name} checked={added[x.id]!=null}
                onChange={e=>{
                  const next={...added};
                  if(e.target.checked)next[x.id]="1";else delete next[x.id];
                  add(next);
                }}/>
                {x.name} · {x.unit && !!x.included ? x.included+" included · " : ""}{amount(x.price)}{x.unit?" / "+x.unit:""}
              </label>
              {x.unit && added[x.id]!=null && <input type="number" aria-label={x.name+" quantity"} required min={1} max={maxUnits}
                step="1" value={added[x.id]} onChange={e=>add({...added,[x.id]:e.target.value})}/>}
            </div>)}</>}
          <div className="finder-cycle" role="group" aria-label="Quote billing cycle">
            {(["monthly","yearly"] as const).map(p=><button type="button" key={p} aria-pressed={period===p} onClick={()=>{keepSelection();setPeriod(p)}}>
              {p==="monthly"?"Monthly":"Yearly"}
            </button>)}
          </div>
        </fieldset>
      </form>
    </div>
    <div className="finder-right">
      {failed?<div role="alert"><p>Could not load current rates.</p>
        <button type="button" onClick={()=>retry(x=>x+1)}>Try again</button></div>:
        !preview && live===undefined?<p>Loading feature prices…</p>:
        validation?<p role="status">{validation}</p>:
        rates && quote?<Breakdown rates={rates} need={need} quote={quote}/>:
        <div className="finder-result"><span>Custom pricing</span><strong>Price on request</strong>
          <p>Send your selection for a detailed quote. Online rates are not yet available.</p></div>}
      {changed && <div className="rates-warning" role="alert">Rates changed. Review the updated prices and reselect any add-ons.
        <button type="button" onClick={()=>{setChanged(false);setError("")}}>Use updated rates</button></div>}
      {!preview && (sent?<div role="status" className="finder-success"><Check size={24}/><h3>Request received</h3>
        <p>Your requirements are saved for the LENLU team. No payment was taken.</p><a href="/pricing">Compare all plans →</a></div>:
      <div className="finder-contact" onChangeCapture={keepSelection}>
        <h3>Request a custom quote</h3>
        <p>Send your selection for confirmation. No payment or subscription change is made here.</p>
        <label>Business or event name<input disabled={busy} required maxLength={100} form="quote-request" name="business" autoComplete="organization"/></label>
        <label>Reply email<input disabled={busy} required type="email" maxLength={250} form="quote-request" name="email" autoComplete="email"/></label>
        <label>Other requirements (optional)<textarea disabled={busy} form="quote-request" name="notes" rows={2} maxLength={600} placeholder="Seasonal events, budget or integrations"/></label>
        <button form="quote-request" type="submit" disabled={disabled}>{busy?"Sending…":"Request my quote"} <ArrowRight size={17}/></button>
        {error && <p role="alert">{error}</p>}
      </div>)}
    </div>
  </section>
}
