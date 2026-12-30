import {test,after} from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import type {Tenant, User} from "../shared/model";

Object.assign(process.env,{NODE_ENV:"test",ADMIN_PASSWORD:randomUUID(),ADMIN_EMAIL:"fixture@example.invalid",QR_SECRET:randomUUID()});
assert.match(process.env.MONGODB_TEST_URI||"mongodb://127.0.0.1:27017/",/^mongodb:\/\/127\.0\.0\.1:/);
const {packagesFor}=await import("../server/native");
const {connection}=await import("../server/db");
const {db,client}=connection();
assert.match(db.databaseName,/^lenlu_test_[a-f0-9]{32}$/);
after(async()=>{
  try{await db.dropDatabase()}finally{await client.close()}
});

function menu(role:User["role"],flags=[true,true,true],scope:Partial<User>={}){
  const [retail,commerce,events]=flags;
  const tenant:Tenant={id:"shop",name:"Example shop",slug:"shop",brand:{},plan:"Starter",features:{retail,commerce,events}};
  const actor:User={id:"staff",name:"Fixture",tenant_id:tenant.id,agency:false,role,department:"all",...scope};
  const raw=packagesFor(tenant,actor);
  const result={screens:new Set<string>(),forms:new Set<string>()};
  for(const [id,encoded] of Object.entries(raw)){
    const bundle=JSON.parse(encoded);
    assert.equal(bundle.id,id);
    assert.equal(bundle.schema,1);
    for(const screen of bundle.screens)result.screens.add(screen);
    for(const form of bundle.forms||[]){
      assert.ok(result.screens.has(form.parent));
      result.forms.add(form.action);
    }
  }
  return result;
}
const managers=["sale","inventory","putAway","receive","orders","pack","events","checkin","bookings","bills","studio","settings","customers"];
const create=["product","newOrder","event","customer"];
const matrix:[User["role"],string[],string[]][]=[
  ["owner",[...managers,"home","receipts","google"],create],
  ["manager",managers,create],
  ["floor",["sale","inventory","putAway"],[]],
  ["cashier",["sale"],[]],
  ["packer",["orders","pack"],[]],
  ["gate",["events","checkin"],[]],
];
for(const [role,screens,forms] of matrix)test("Native module grants for "+role,()=>{
  const actual=menu(role);
  assert.deepEqual(actual.screens,new Set(screens));
  assert.deepEqual(actual.forms,new Set(forms));
  const disabled=menu(role,[false,false,false]);
  for(const screen of ["inventory","receive","sale","orders","pack","checkin","events","bookings","customers"])
    assert.equal(disabled.screens.has(screen),false);
  assert.equal(disabled.forms.size,0);
});
test("Scoped managers and agency staff cannot install owner packages",()=>{
  const assigned=menu("manager",undefined,{event_id:"fixture"});
  assert.equal(assigned.screens.has("bookings"),false);
  assert.equal(assigned.forms.has("event"),false);
  assert.equal(menu("owner",undefined,{department:"grocery"}).screens.has("google"),false);
  assert.equal(menu("owner",undefined,{agency:true}).screens.size,0);
});
