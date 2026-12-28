export type SalesRules = {
  opens: string | null;
  closes: string | null;
  limit: number;
};
export type VisitorInfo = {
  agenda: string;
  access: string;
  refunds: string;
  contact: string;
};
export type PageOptions = {
  sales?: SalesRules;
  info?: VisitorInfo;
  pageVersion?: number;
};
export function salesPhase(rules?: SalesRules, now = Date.now()) {
  if (rules?.opens && Date.parse(rules.opens) > now) return "scheduled";
  if (rules?.closes && Date.parse(rules.closes) <= now) return "closed";
  return "open";
}
export function validateWindow(rules: SalesRules | undefined, end: Date) {
  if (!rules) return;
  const close = rules.closes ? Date.parse(rules.closes) : +end;
  if (close > +end || (rules.opens && Date.parse(rules.opens) >= close))
    throw Error("Open sales before closing them and close sales by the end of the event.");
}
export function eventCover(image: string) {
  return /^(https:\/\/|data:image\/|\/media\/)/.test(image)
    ? image
    : "/programme/" + (image || "hall") + ".jpg";
}

export type PublicEvent = PageOptions & {
  name: string;
  organizer: string;
  description: string;
  cover: string;
  banner?: string;
  starts_at: string;
  ends_at: string;
  venue: string;
  currency: string;
  tiers: {name:string;price:number;available?:number}[];
};

export function eventMetadata(e:PublicEvent, url:string) {
  const description=(e.description || e.name+" at "+e.venue).trim().slice(0,160);
  const media=e.banner||eventCover(e.cover);
  let image:string|undefined;
  try{
    const link=new URL(media,url);
    if(["https:","http:"].includes(link.protocol)&&!link.username&&!link.password) image=link.href;
  }catch{ /* Legacy media may no longer be valid. */ }
  const phase=salesPhase(e.sales);
  const event={
    "@context":"https://schema.org",
    "@type":"Event",
    name:e.name,url,image,description:e.description||description,
    startDate:e.starts_at,endDate:e.ends_at,
    location:{"@type":"Place",name:e.venue},
    organizer:{"@type":"Organization",name:e.organizer},
    offers:e.tiers.map(t=>({
      "@type":"Offer",name:t.name,price:t.price/100,priceCurrency:e.currency,url,
      validFrom:e.sales?.opens||undefined,validThrough:e.sales?.closes||undefined,
      availability:t.available==null?undefined:"https://schema.org/"+
        (phase==="closed"?"Discontinued":!t.available?"SoldOut":phase==="scheduled"?"PreSale":"InStock"),
    })),
  };
  return {url,image,description,title:e.name+" · "+e.organizer+" | Lenlu BM",
    json:JSON.stringify(event).replaceAll("<","\\u003c")};
}
