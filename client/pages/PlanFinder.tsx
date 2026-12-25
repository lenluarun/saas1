import { useState } from "react";
import { ArrowRight, Check, SlidersHorizontal } from "lucide-react";
import { matchPlan, quantities, work, type Need, type Plan } from "../../shared/planFinder";
import { api } from "../offline";
import { money } from "../../shared/model";
import "./finder.css";

const inr = (n:number) => money(n, n%100 ? 2 : 0, "INR");
type Field = keyof Need["counts"];
const fields = Object.keys(quantities) as Field[];
const services = Object.keys(work) as Need["services"];
const defaults = {staff:1, branches:1, products:0, invoices:0, events:1, tickets:0};

export function PlanFinder({plans, failed, yearly}: {plans?:Plan[], failed:boolean, yearly:boolean}) {
  const [period, setPeriod]=useState<Need["period"]>(yearly?"yearly":"monthly");
  const [selected,setSelected]=useState<Need["services"]>(() => {
    const service=new URLSearchParams(location.search).get("service");
    return [service==="commerce"||service==="retail"?service:"events"];
  });
  const [values,setValues]=useState<Record<Field,string>>(
    () => Object.fromEntries(fields.map(key=>[key,String(defaults[key])])) as Record<Field,string>
  );
  const [busy,setBusy]=useState(false);
  const [sent,setSent]=useState(false);
  const [error,setError]=useState("");
  const active=fields.filter(k=>k==="staff" || k==="branches" || k==="invoices" ||
    (k==="products"?selected.includes("retail")||selected.includes("commerce"):selected.includes("events")));
  const counts={...defaults};
  for(const k of fields)counts[k]=active.includes(k)?Number(values[k]):0;
  const ready=selected.length>0 && active.every(k=>values[k]!=="" && Number.isInteger(counts[k]) &&
    counts[k]>=(k==="staff"?1:0) && counts[k]<=1000000000);
  const need={services:selected,period,counts};
  const match=ready && plans && !failed ? matchPlan(plans,need):undefined;
  const annual=period==="yearly";
  const fee=annual?match?.annual:match?.monthly;
  const saving=match?.monthly && match.annual!=null?match.monthly*12-match.annual:0;
  return <section className="finder" aria-label="Custom pricing">
    <div className="finder-left">
      <div className="finder-kicker"><SlidersHorizontal size={16}/> Custom pricing</div>
      <h2>Build your plan</h2>
      <p>Choose what you need. We’ll compare your requirements with the current plans in rupees.</p>
      <form id="quote-request" onSubmit={async e=>{
        e.preventDefault();
        if(!ready || busy || sent) return;
        const form=new FormData(e.currentTarget);
        setError("");setBusy(true);
        try{
          await api("/contact",{type:"quote",...need,business:form.get("business"),email:form.get("email"),notes:form.get("notes")});
          setSent(true);
        }catch(e:any){setError(e.message)}
        finally{setBusy(false)}
      }}>
        <fieldset disabled={busy || sent}>
          <legend>What do you run?</legend>
          <div className="finder-services">
            {services.map(k=><label key={k} className={selected.includes(k)?"chosen":""}>
              <input type="checkbox" checked={selected.includes(k)} onChange={e=>setSelected(e.target.checked?[...selected,k]:selected.filter(x=>x!==k))}/>
              {work[k]}
            </label>)}
          </div>
          <div className="finder-fields">
            {active.map(k=><label key={k}>{quantities[k]}
              <input name={k} type="number" inputMode="numeric" min={k==="staff"?1:0} max={1000000000} step="1" required
                value={values[k]} onFocus={e=>e.currentTarget.select()}
                onChange={e=>setValues({...values,[k]:e.target.value})}/>
            </label>)}
          </div>
          <p>Use total capacity. Include invoices for any ticket sales and online orders. Enter zero for anything you don’t need.</p>
          <div className="finder-cycle" role="group" aria-label="Quote billing cycle">
            {(["monthly","yearly"] as const).map(p=><button type="button" key={p} aria-pressed={period===p} onClick={()=>setPeriod(p)}>
              {p==="monthly"?"Monthly":"Yearly"}
            </button>)}
          </div>
        </fieldset>
      </form>
    </div>
    <div className="finder-right">
      <div className="finder-result" aria-live="polite">
        {!ready?<p>Select at least one service and check your quantities.</p>:failed?
          <p>Live prices are unavailable. You can still request a quote.</p>:!plans?<p>Checking current plans…</p>:
          match && fee!=null?<><span>Lowest published match · {match.name}</span>
          <strong>{inr(fee)} <small>/ {annual?"year":"month"}</small></strong>
          {saving>0 && <p>{annual?"You save ":"Switch to yearly to save "}{inr(saving)} per year.</p>}
          {match.name==="Free" && fee===0 && <a href="/signup">Start with Free →</a>}
          </>:<><span>Outside standard plans</span><strong>Individual quote</strong><p>We’ll review your capacity and features before setting a price.</p></>}
      </div>
      {sent?<div role="status" className="finder-success"><Check size={24}/><h3>Request received</h3><p>Your requirements are saved for the LENLU team. No payment was taken.</p><a href="/pricing">Compare all plans →</a></div>:
      <div className="finder-contact">
        <h3>Request a custom quote</h3>
        <p>Get a price for your business, including any requirements beyond the published plans.</p>
        <label>Business or event name<input required maxLength={100} form="quote-request" name="business" autoComplete="organization"/></label>
        <label>Reply email<input required type="email" maxLength={250} form="quote-request" name="email" autoComplete="email"/></label>
        <label>Other requirements (optional)<textarea form="quote-request" name="notes" rows={2} maxLength={600} placeholder="Seasonal events, budget or integrations"/></label>
        <button form="quote-request" type="submit" disabled={busy||!ready}>{busy?"Sending…":"Request my quote"} <ArrowRight size={17}/></button>
        {error && <p role="alert">{error}</p>}
      </div>}
    </div>
  </section>
}
