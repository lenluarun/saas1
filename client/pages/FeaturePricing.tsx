import { useEffect, useState } from "react";
import { Plus, ArrowUpRight } from "lucide-react";
import { api, loadApi } from "../offline";
import { PlanFinder } from "./PlanFinder";
import {
  fields, services, work, quantities, maxRate, maxUnits, maxExtras,
  type Rates, type RateState,
} from "../../shared/planFinder";

const eventOptions = [
  {name:"Custom event pages",unit:"page"},
  {name:"QR gate scanning",unit:"scanner"},
  {name:"Organizer UPI reconciliation",unit:""},
  {name:"Agreement management",unit:"agreement"},
  {name:"Sponsored banners",unit:"banner"},
  {name:"Promotional videos",unit:"video"},
  {name:"Registration forms",unit:"form"},
  {name:"Team passes",unit:"pass"},
];
function empty():Rates {
  const zero={price:0, included:0};
  return {base:0,discountBps:0,fees:{events:0,retail:0,commerce:0},
    units:{staff:zero,branches:zero,events:zero,tickets:zero,products:zero,invoices:zero},
    extras:[]};
}

function NumberField({label,value,change,kind="money"}:{
  label:string;value:number;change:(n:number)=>void;kind?:"money"|"count"|"percentage";
}) {
  const scale=kind==="count"?1:100;
  return <label>{label}
    <input type="number" required min={0} max={kind==="percentage"?100:kind==="count"?maxUnits:maxRate/100}
      step={1/scale} inputMode={kind==="count"?"numeric":"decimal"} defaultValue={value/scale}
      onFocus={e=>e.target.select()}
      onChange={e=>change(Math.round(Math.max(0,Math.min(Number(e.target.max),Number(e.target.value)||0))*scale))}/>
  </label>;
}
export function FeaturePricing(){
  const [state,setState]=useState<RateState>();
  const [rates,set]=useState<Rates>(empty);
  const [serial,reset]=useState(0);
  const [busy,wait]=useState(false);
  const [err,error]=useState("");
  const [msg,message]=useState("");
  const [valid,check]=useState(true);
  const show=(r:Rates)=>{set(r);reset(s=>s+1);check(true)};
  const load=async()=>{
    wait(true);error("");message("");
    try{
      const result:RateState=await loadApi("/owner/feature-pricing");
      setState(result);
      show(result.draft||result.published?.rates||empty());
    }catch(e:any){error(e.message)}
    finally{wait(false)}
  };
  useEffect(()=>{void load()},[]);
  const dirty=!!state && JSON.stringify(state.draft||empty())!==JSON.stringify(rates);
  const live=state?.published;
  const isPublished=!!live && JSON.stringify(live.rates)===JSON.stringify(rates);
  async function save(action:"draft"|"publish"|"pause"){
    if(!state||busy)return;
    if(action==="publish" && !confirm("Publish these rates to the public calculator? Zero prices will be free. Existing subscriptions keep their agreed prices."))return;
    if(action==="pause" && !confirm("Hide public prices and switch to quotes by request? Saved rates will be kept."))return;
    wait(true);error("");message("");
    try{
      const result:RateState=await api("/owner/feature-pricing",{
        action,revision:state.revision,...(action==="pause"?{}:{rates}),
      });
      setState(result);
      if(action!=="pause")show(result.draft!);
      message(action==="draft"?"Private draft saved. Public prices are unchanged.":
        action==="pause"?"Prices paused. Visitors can still request a quote.":"Rates published. The public calculator now uses your prices.");
    }catch(e:any){error(e.message)}
    finally{wait(false)}
  }
  if(!state)return err?<div role="alert">{err} <button onClick={()=>void load()}>Retry</button></div>:<p role="status">Loading feature prices…</p>;
  return <div className="rate-editor">
    <section className="bm-box">
      <div className="bm-row">
        <h2>{live?"Public rates · version "+live.version:"Public prices are off"}</h2>
        <a href="/pricing/custom" target="_blank" rel="noreferrer">Open public calculator <ArrowUpRight size={15}/></a>
      </div>
      <p>Set monthly rates in Indian rupees. Drafts are private. Existing contracts and standard plans keep their prices.</p>
      <p>Leave a rate at ₹0 to include it at no additional charge. Use the preview below to try a customer selection.</p>
      <div className="bm-row">
        <b>{dirty?"Unsaved changes":isPublished?"Showing published prices":state.draft?"Showing saved draft":"No prices published yet"}</b>
        <div className="rate-actions">
          <button type="button" disabled={busy} onClick={()=>{if(!dirty||confirm("Discard your edits and reload?"))void load()}}>Reload</button>
          {live && !isPublished && <button type="button" disabled={busy} onClick={()=>{if(!dirty||confirm("Replace this form with the public prices?"))show(live.rates)}}>Load published prices</button>}
          {live && <button type="button" disabled={busy} onClick={()=>void save("pause")}>Pause prices</button>}
        </div>
      </div>
    </section>
    <form id="edit-prices" key={serial} onSubmit={e=>{e.preventDefault();
        const target=(e.nativeEvent as SubmitEvent).submitter;
        void save(target?.getAttribute("value")==="publish"?"publish":"draft");
      }} onInput={e=>{check(e.currentTarget.matches(":valid"));message("");error("")}}>
      <fieldset disabled={busy}>
        <section className="bm-box">
          <h3>Base fee and yearly discount</h3>
          <div className="rate-grid">
            <NumberField label="Base fee per month (₹)" value={rates.base} change={base=>set({...rates,base})}/>
            <NumberField label="Yearly discount (%)" kind="percentage" value={rates.discountBps} change={discountBps=>set({...rates,discountBps})}/>
          </div>
          <p>The yearly total is 12 monthly payments less this discount.</p>
        </section>
        <section className="bm-box">
          <h3>Feature prices</h3>
          <p>Each selected feature adds its fee once per month.</p>
          <div className="rate-grid">
            {services.map(k=><NumberField key={k} label={work[k]+" (₹)"} value={rates.fees[k]}
              change={price=>set({...rates,fees:{...rates.fees,[k]:price}})}/>)}
          </div>
        </section>
        <section className="bm-box">
          <h3>Quantity prices</h3>
          <p>Only units above the included quantity are charged. Enter the rate for one additional unit.</p>
          {fields.map(k=>{
            const row=rates.units[k];
            const update=(patch:Partial<typeof row>)=>set({...rates,units:{...rates.units,[k]:{...row,...patch}}});
            return <div className="rate-unit" key={k}>
              <b>{quantities[k]}</b>
              <NumberField label={quantities[k]+" included"} kind="count" value={row.included}
                change={included=>update({included})}/>
              <NumberField label={quantities[k]+" rate (₹)"} value={row.price} change={price=>update({price})}/>
            </div>
          })}
        </section>
        <section className="bm-box">
          <h3>Optional features</h3>
          <p>Add any extra service. Leave the unit blank for a fixed monthly fee, or name a unit and set how many are included. Only units above that allowance are billed.</p>
          <label>Add an event feature to pricing
            <select value="" disabled={rates.extras.length>=maxExtras} onChange={e=>{
              const name=e.target.value;
              if (!name) return;
              const unit=eventOptions.find(x=>x.name===name)?.unit || "";
              message("");
              set({...rates,extras:[...rates.extras,{id:crypto.randomUUID(),name,unit,price:0}]});
            }}>
              <option value="">Choose an event feature</option>
              {eventOptions.filter(o=>!rates.extras.some(x=>x.name.trim().toLowerCase()===o.name.toLowerCase()))
                .map(o=><option key={o.name}>{o.name}</option>)}
            </select>
          </label>
          <label>Add a billing feature to pricing
            <select value="" disabled={rates.extras.length>=maxExtras} onChange={e=>{
              const name=e.target.value;
              if(!name)return;
              message("");
              set({...rates,extras:[...rates.extras,{id:crypto.randomUUID(),name,unit:"",price:0}]});
            }}>
              <option value="">Choose a feature</option>
              {["Quotation management","Instalment receipts","Customer statements","Receivables ageing","Expense tracking","Cashbook reports","Payment reminders","Barcode inventory","Returns and exchanges","GST reporting","Loyalty and store credit","Invoice PDF delivery"]
                .filter(n=>!rates.extras.some(x=>x.name.trim().toLowerCase()===n.toLowerCase()))
                .map(name=><option key={name}>{name}</option>)}
            </select>
          </label>
          <p>These options set quote prices only. They leave existing business access unchanged. Review each rate before publishing.</p>
          {rates.extras.map(x=>{
            const update=(patch:Partial<typeof x>)=>set({...rates,extras:rates.extras.map(row=>row.id===x.id?{...row,...patch}:row)});
            return <div key={x.id} className="rate-extra">
              <label>Feature name<input required maxLength={60} value={x.name} onChange={e=>update({name:e.target.value})}/></label>
              <label>Unit (optional)<input maxLength={30} placeholder="e.g. scanner" value={x.unit} onChange={e=>update({unit:e.target.value,...(!e.target.value.trim()?{included:undefined}:{})})}/></label>
              {x.unit.trim() && <NumberField label="Feature units included" kind="count" value={x.included||0} change={included=>update({included})}/>}

              <NumberField label="Feature rate (₹)" value={x.price} change={price=>update({price})}/>
              <button type="button" onClick={()=>{set({...rates,extras:rates.extras.filter(row=>row.id!==x.id)});check(true);message("")}}>Remove</button>
            </div>
          })}
          <button type="button" disabled={rates.extras.length>=maxExtras} onClick={()=>{message("");set({...rates,extras:[...rates.extras,{id:crypto.randomUUID(),name:"",unit:"",price:0}]})}}>
            <Plus size={16}/> Add feature
          </button>
        </section>
      </fieldset>
      <div className="rate-toolbar bm-box">
        {err && <p role="alert">{err}</p>}
        {msg && <p role="status">{msg}</p>}
        <div className="rate-actions">
          <button type="submit" value="draft" disabled={busy}>Save draft</button>
          <button type="submit" value="publish" className="gold" disabled={busy||isPublished}>Publish prices</button>
        </div>
      </div>
    </form>
    <div className="rate-preview">
      {valid?<PlanFinder preview={rates} yearly={false}/>:<p>Complete the required fields to see the price preview.</p>}
    </div>
    <a href="/owner/notifications">Review customer enquiries →</a>
  </div>
}
