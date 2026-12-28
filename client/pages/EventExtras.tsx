import { useState } from "react";
import { CalendarPlus, Link2 } from "lucide-react";
import type { PublicEvent } from "../../shared/eventPage";
import { download } from "../ui";

const stamp=(value:string|Date)=>new Date(value).toISOString().replace(/[-:]/g,"").replace(/\.\d{3}/,"");
const plain=(s:string)=>s.replaceAll("\\","\\\\").replace(/\r\n?|\n/g,"\\n").replace(/[,;]/g,v=>"\\"+v);
function fold(line:string){
  const enc=new TextEncoder();
  let parts="",bytes=0;
  for(const letter of line){
    const n=enc.encode(letter).length;
    if(bytes+n>75){parts+="\r\n ";bytes=1}
    parts+=letter;bytes+=n;
  }
  return parts;
}
export function EventExtras({event:e,href}:{event:PublicEvent & {slug?:string;id:string;tenant_id:string};href:string}){
  const url=location.origin+href;
  const [feedback,set]=useState("");
  const info=e.info;
  function calendar(){
    const data=[
      "BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//Lenlu BM//Events//EN","BEGIN:VEVENT",
      "UID:"+plain(e.tenant_id+"-"+e.id)+"@"+location.hostname,
      "DTSTAMP:"+stamp(new Date()),"DTSTART:"+stamp(e.starts_at),"DTEND:"+stamp(e.ends_at),
      "SUMMARY:"+plain(e.name),"LOCATION:"+plain(e.venue||""),
      "DESCRIPTION:"+plain((e.description||"")+"\n"+url),"URL:"+url,
      "END:VEVENT","END:VCALENDAR","",
    ].map(fold).join("\r\n");
    download((e.slug||"event")+".ics",new Blob([data],{type:"text/calendar;charset=utf-8"}));
  }
  return <div className="event-guide">
    <div className="guide-tools">
      <button onClick={async()=>{try{await navigator.clipboard.writeText(url);set("Link copied")}catch{set(url)}}}>
        <Link2 size={16}/>Copy event link
      </button>
      {Number.isFinite(Date.parse(e.starts_at))&&Number.isFinite(Date.parse(e.ends_at))&&
        <button onClick={calendar}><CalendarPlus size={16}/>Add to calendar</button>}
    </div>
    {feedback&&<p role="status">{feedback}</p>}
    {info&&<>
      {info.agenda&&<section><h3>Schedule and highlights</h3><p>{info.agenda}</p></section>}
      {info.access&&<section><h3>Getting there and accessibility</h3><p>{info.access}</p></section>}
      {info.refunds&&<section><h3>Cancellation and refunds</h3><p>{info.refunds}</p></section>}
      {info.contact&&<section><h3>Questions about this event?</h3><a href={"mailto:"+info.contact}>{info.contact}</a></section>}
    </>}
  </div>;
}
