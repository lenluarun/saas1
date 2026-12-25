import test from "node:test";
import assert from "node:assert/strict";
import { matchPlan, type Need } from "../shared/planFinder";

test("price matching respects the current rates, billing cycle, limits and requested tools",()=>{
  const counts={staff:2,branches:1,events:1,tickets:25,products:0,invoices:0};
  const need:Need={services:["events"],period:"monthly",counts};
  const plan={name:"Starter",features:{events:true},monthly:120000,annual:1440000,limits:{...counts}};
  const plans=[plan,{...plan,name:"Growth",monthly:140000,annual:1300000,limits:{...counts,tickets:null}},
    {...plan,name:"Custom",monthly:0,annual:0}];
  assert.equal(matchPlan(plans,need)?.name,"Starter");
  assert.equal(matchPlan(plans,{...need,period:"yearly"})?.name,"Growth");
  assert.equal(matchPlan(plans,{...need,counts:{...counts,tickets:26}})?.name,"Growth");
  assert.equal(matchPlan(plans,{...need,services:["events","commerce"]}),undefined);
  assert.equal(matchPlan(plans,{...need,counts:{...counts,staff:3}}),undefined);
  assert.equal(matchPlan([{...plan,limits:undefined}],need),undefined);
  assert.equal(matchPlan([{...plan,monthly:0}],need)?.monthly,0);
});
