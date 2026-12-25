import { useState } from "react";
import { ArrowUpRight, ArrowRight, Ticket, Store, Boxes, Check } from "lucide-react";
import "./landing.css";

const workflows = [
  {name:"Events & ticketing",icon:Ticket,heading:"From the first booking to the gate",
    text:"Give each event a short link, set prices for individual and group passes, and track capacity as tickets sell.",
    items:["Custom posters, banners and registration questions","Direct UPI with bank reference review","Single-use QR passes and gate scanning"],href:"/events/manage",action:"Manage events",service:"events"},
  {name:"Retail & billing",icon:Store,heading:"Keep the counter moving",
    text:"Scan items, take split payments and issue GST invoices. Check stock and customer balances from the same workspace.",
    items:["Barcode scanning and batch inventory","Digital receipts and returns","Customer loyalty and store credit"],href:"/signup",action:"Register a store",service:"retail"},
  {name:"Online orders",icon:Boxes,heading:"Track orders through dispatch",
    text:"Give your team a shared record of what was ordered, packed and shipped. Customers can follow the order from a private link.",
    items:["Order records and payment links","Barcode checks while packing","Customer tracking links"],href:"/signup",action:"Register a business",service:"commerce"},
];
type Props={
  content:{title?:string,intro?:string,hero?:string,label?:string,accent?:string};
  feature?:{name:string,href:string,image:string};
};
export function Landing({content,feature}:Props){
  const [selected,pick]=useState(0);
  const w=workflows[selected];
  return <div className="bm-landing" style={{"--brand-tone":content.accent||"#ffdc34"} as React.CSSProperties}>
    <section className="posterhero launch">
      <div className="launch-copy">
        <div className="launch-kicker"><i/>{content.label||"Business tools by Lenlu Groups"}</div>
        <h1 className={content.title?"launch-custom":""}>{content.title||
          <>Sell tickets.<br/>Run your<br/>business<span>.</span></>}
        </h1>
        <p>{content.intro||"Publish events, take UPI payments, manage stock and send GST invoices from one workspace."}</p>
        <div className="launch-actions">
          <a href="/signup" className="launch-button">Get started <ArrowUpRight size={19}/></a>
          <a href="/pricing/custom" className="launch-button quote-link">Get custom pricing <ArrowRight size={18}/></a>
        </div>
        <a className="landing-events" href="/events">Looking for tickets? <b>Browse events ↗</b></a>
      </div>
      <div className="posterart launch-art">
        <img src={content.hero||feature?.image||"/programme/music.jpg"} alt={content.hero?"":feature?.name||"DJ performing at a live event"} fetchPriority="high"/>
        {feature?<a className="featurecard" href={feature.href}><div><small>Featured event</small><strong>{feature.name}</strong></div><ArrowUpRight size={30}/></a>:
         !content.hero && <div className="launch-pass" aria-hidden="true">
          <div className="pass-copy"><div>LENLU BM <span>✳</span></div><strong>Event pass</strong><small>General admission</small></div>
          <div className="pass-stub"><div/><span>ADMIT ONE</span></div>
         </div>}
      </div>
    </section>
    <div className="launch-tools" role="group" aria-label="Explore business tools">
      {workflows.map(({name,icon:Icon},i)=><button key={name} type="button" aria-pressed={i===selected} onClick={()=>pick(i)}>
        <Icon size={22}/><span>{name}</span><ArrowRight size={17}/>
      </button>)}
    </div>
    <section className="launch-detail" aria-live="polite">
      <div>
        <h2>{w.heading}</h2>
        <p>{w.text}</p>
        <div><a href={w.href}>{w.action} ↗</a><a href="/features">Explore features</a></div>
      </div>
      <ul>{w.items.map(item=><li key={item}><Check size={17}/>{item}</li>)}</ul>
    </section>
    <section className="launch-pricing">
      <div><div className="launch-kicker"><i/>Custom pricing</div><h2>What does your business need?</h2>
        <p>Choose your tools, team size and capacity. Build an itemized quote for just the features and quantities you select.</p>
      </div>
      <div><a href={"/pricing/custom?service="+w.service} className="launch-button">Build my plan <ArrowRight size={18}/></a>
        <a href="/pricing">Compare monthly and yearly pricing →</a></div>
    </section>
  </div>
}
