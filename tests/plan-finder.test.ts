import test from "node:test";
import assert from "node:assert/strict";
import { calculate, type Need, type Rates } from "../shared/planFinder";

const zero={price:0,included:0};
const rates:Rates={
  base:10000,discountBps:1000,fees:{events:20000,retail:7000,commerce:3000},
  units:{
    staff:{price:3000,included:2},tickets:{price:250,included:50},
    products:{price:25,included:0},branches:zero,invoices:zero,events:zero,
  },
  extras:[{id:"scanner",name:"Scanners",unit:"device",price:4000},{id:"support",name:"Support",unit:"",price:1000}],
};
const need:Need={
  services:["events"],period:"monthly",
  counts:{staff:7,branches:0,events:1,tickets:250,products:0,invoices:0},
  extras:[{id:"scanner",count:3}],
};
test("owner rates, allowances, add-on quantities and yearly discount are independent of plans",()=>{
  const a=calculate(rates,need);
  assert.equal(a.monthly,107000);
  assert.equal(a.total,a.monthly);
  assert.equal(a.yearly,1155600);
  assert.equal(a.saving,128400);
  assert.equal(calculate(rates,{...need,period:"yearly"}).total,a.yearly);
  assert.equal(calculate(rates,{...need,services:["events","retail"],counts:{...need.counts,products:40}}).monthly,a.monthly+8000);
  assert.equal(calculate(rates,{...need,counts:{...need.counts,staff:1,tickets:49}}).monthly,42000);
  assert.equal(calculate(rates,{...need,extras:[{id:"support",count:1}]}).monthly,96000);
  assert.equal(calculate({...rates,discountBps:10000},need).yearly,0);
});
test("owner-defined features charge only units above the included amount",()=>{
  const tiers={...rates,extras:[{...rates.extras[0],included:2}]};
  const quote=calculate(tiers,need);
  assert.equal(quote.monthly,99000);
  assert.equal(quote.yearly,1069200);
  assert.equal(calculate(tiers,{...need,extras:[{id:"scanner",count:1}]}).monthly,95000);
  assert.throws(()=>calculate({...rates,extras:[{...rates.extras[0],included:-1}]},need));
});
test("a half-paisa is rounded only on the final annual total",()=>{
  const r={...rates,base:1,fees:{...rates.fees,events:0},discountBps:1250};
  const q=calculate(r,{...need,counts:{...need.counts,staff:1,tickets:0},extras:[]});
  assert.equal(q.monthly,1);
  assert.equal(q.yearly,11);
});
test("reject duplicates, incompatible inputs, unknown options, fractions and unsafe totals",()=>{
  assert.throws(()=>calculate(rates,{...need,services:["events","events"]}));
  assert.throws(()=>calculate(rates,{...need,services:["retail"]}));
  for(const extras of [[...need.extras,...need.extras],[{id:"unknown",count:1}],[{id:"support",count:2}],[{id:"scanner",count:0.5}]])
    assert.throws(()=>calculate(rates,{...need,extras}));
  assert.throws(()=>calculate({...rates,units:{...rates.units,tickets:{price:1000000000,included:0}}},
    {...need,counts:{...need.counts,tickets:1000000000}}));
});