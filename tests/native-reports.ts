// Deterministic register spanning Sunday/Monday and May/June at IST midnight.
// Values are integer paise. The final sale appears twice after a simulated retry.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import Papa from "papaparse";

const cash = (amount:number) => ({method:"Cash",amount});
const card = (amount:number) => ({method:"Card",amount});
const midnight = "2026-05-31T18:30:00.000Z";
const former = {cashier_id:"removed",cashier:"Former",cashier_department:"Back"};
const current = {cashier_id:"staff",cashier:"Original",cashier_department:"Front"};
const split = {
  ...current,id:"A",reference:"A",created_at:"2026-05-31T18:29:59.999Z",channel:"Retail POS",
  total:10000,tax:1000,discount:500,items:[{qty:2}],payments:[cash(6000),card(4000)],
  status:"Partially refunded",refundTotal:2500,credits:[{
    created_at:midnight,total:2500,tax:250,discount:125,items:[{qty:0.5}],payments:[cash(2500)]
  }]
};
const returned = {
  ...former,id:"B",reference:"B",created_at:midnight,channel:"Web",status:"Refunded",
  total:3000,tax:300,items:[{qty:1}],payments:[card(3000)],credits:[{
    reference:"CR-B",replacement:"C",created_at:midnight,total:3000,tax:300,items:[{qty:1}],payments:[card(3000)]
  }]
};
const replacement = {
  ...former,id:"C",reference:"C",replacementFor:"CR-B",created_at:"2026-06-01T06:30:00.000Z",
  channel:"Retail POS",status:"Partially paid",total:5000,tax:500,discount:200,
  items:[{qty:1.25}],payments:[cash(1500),{method:"UPI",amount:2000}]
};
const last = {
  ...current,id:"D",reference:"D",created_at:midnight,channel:"Retail POS",status:"Paid",
  total:2000,tax:200,items:[{qty:1}],payments:[cash(2000)]
};

export const reportFixture = {
  reportDay:"2026-06-01", syncedAt:"2026-06-01T07:30:00.000Z",
  staff:[{id:"staff",name:"=Renamed",department:"Transfers",role:"cashier"}],
  sales:[split,returned,replacement,last,replacement],lateCreditPayments:[cash(40)]
};

export function verifyReports(cwd:string){
  function rows(name:string){
    const read = (folder:string) => {
      const dir = resolve(cwd,folder);
      const matches = readdirSync(dir).filter(f=>f.startsWith("Lenlu-"+name+"-")&&f.endsWith(".csv"));
      assert.equal(matches.length,1,name);
      return readFileSync(resolve(dir,matches[0]),"utf8");
    };
    const online = read("online");
    assert.equal(read("cached"),online,name+" changed offline");
    for(const folder of ["pending-online","pending-cached"])
      assert.equal(read(folder),online,name+" included a queued receipt");
    const {errors,data} = Papa.parse<string[]>(online,{skipEmptyLines:true});
    assert.deepEqual(errors,[]);
    return data.slice(1);
  }
  const summary = new Map(rows("overall").map(([period,...values])=>[period,values]));
  assert.deepEqual(summary.get("Overall"),["4","200.00","55.00","145.00","36.25","3.75","2","5.75","14.50","15.00"]);
  for(const key of ["Day 2026-05-31","Week 2026-05-25","Month 2026-05"])
    assert.equal(summary.get(key)?.[3],"75.00",key);
  for(const key of ["Day 2026-06-01","Week 2026-06-01","Month 2026-06"])
    assert.equal(summary.get(key)?.[3],"70.00",key);
  const staff = new Map(rows("staff").map(([id,...values])=>[id,values]));
  assert.equal(staff.get("staff")?.[0],"'=Renamed");
  assert.equal(staff.get("staff")?.[2],"Front");
  assert.equal(staff.get("staff")?.[8],"95.00");
  assert.equal(staff.get("removed")?.[0],"Former");
  assert.equal(staff.get("removed")?.[8],"50.00");
  const payments = rows("payments").filter(r=>!r[0]);
  assert.deepEqual(Object.fromEntries(payments.map(r=>[r[2],r[3]])),{Cash:"70.00",Card:"40.00",UPI:"20.00"});
  const hours = rows("hourly").filter(r=>!r[0]);
  assert.equal(hours.length,24);
  assert.deepEqual([0,12,23].map(h=>hours[h][6]),["20.00","50.00","75.00"]);
  const sales=rows("sales-report");
  assert.deepEqual(sales.map(r=>r[0]).sort(),["A","B","C","D"]);
  assert.equal(sales.find(r=>r[0]==="B")?.[1],"2026-06-01 00:00:00");
  assert.deepEqual(rows("z-report"),[["2026-06-01","3","9.60","10.00","0.40"]]);
  console.log("Six cached and online CSV reports match the multi-day register and cash count");
}
