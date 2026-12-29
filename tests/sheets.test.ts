import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { once } from "node:events";
import { SheetStore } from "../server/sheetStore";
import { PDFDict, PDFDocument, PDFName } from "pdf-lib";

async function assertPrivatePdf(response:Response){
  assert.equal(response.status,200);
  assert.match(response.headers.get("content-type")||"",/application\/pdf/);
  const doc=await PDFDocument.load(await response.arrayBuffer());
  const fonts=doc.getPage(0).node.Resources()!.lookup(PDFName.of("Font"),PDFDict);
  for (const script of ["Tamil","Devanagari"])
    assert.ok(fonts.keys().some(key=>key.toString().includes("NotoSans"+script)),script);
}

// Run the actual connector in an isolated stand-in for the Apps Script globals.
function connector(key:string,flush:()=>void=()=>{}) {
  const properties = new Map([["key",key],["book","book"]]);
  const tabs = new Map<string,any>();
  const book = {
    getSheetByName:(s:string) => tabs.get(s),
    insertSheet:(s:string) => {
      let rows:any[][] = [];
      const tab = {clearContents:()=>{rows=[];},getMaxRows:()=>1000,getLastRow:()=>rows.length,
        getRange:()=>({getValues:()=>rows,setValues:(input:any[][])=>{rows=input;}})};
      tabs.set(s,tab);
      return tab;
    }
  };
  return runInNewContext(readFileSync("native/Lenlu-BM-Workspace.gs","utf8")+"\ndoPost",{
    PropertiesService:{getScriptProperties:()=>({getProperty:(k:string)=>properties.get(k),
      setProperty:(k:string,v:string)=>properties.set(k,v)})},
    SpreadsheetApp:{openById:()=>book,flush},
    LockService:{getScriptLock:()=>({waitLock:()=>{},hasLock:()=>true,releaseLock:()=>{}})},
    ContentService:{MimeType:{JSON:"json"},createTextOutput:(text:string)=>({setMimeType:()=>text})}
  });
}

test("owner pairing isolates staff, handles concurrent changes, and never mirrors sales to Mongo", async t => {
  const uri=process.env.MONGODB_TEST_URI || "mongodb://127.0.0.1:27017/?replicaSet=rs0";
  const dbName="lenlu_bm_control_"+randomUUID().replaceAll("-","");
  Object.assign(process.env,{NODE_ENV:"test",BM_CONTROL_URI:uri,BM_CONTROL_DB:dbName,
    ADMIN_EMAIL:"admin@example.invalid",ADMIN_PASSWORD:randomUUID(),QR_SECRET:randomUUID()});
  const {app}=await import("../server/index");
  const {connection,withControl}=await import("../server/db");
  const {initialize}=await import("../server/schema");
  const {hashPassword}=await import("../server/crypto");
  const {openSheet,call}=await import("../server/nativeSheets");
  const site=connection(), control=withControl(()=>connection());
  const server=app.listen(0,"127.0.0.1");
  await once(server,"listening");
  const endpoint="http://127.0.0.1:"+(server.address() as any).port+"/api";
  const fetchLocal=globalThis.fetch;
  const pair={key:"a".repeat(64),url:"https://script.google.com/macros/s/"+"a".repeat(60)+"/exec"};
  const faults={flush:false,dropAck:false,corruptRead:false};
  const post=connector(pair.key,()=>{if(faults.flush)throw Error("Interrupted flush")});
  globalThis.fetch=async (input,options)=>{
    assert.equal(input,pair.url);
    const reply=post({postData:{contents:options?.body}});
    if(faults.dropAck||faults.corruptRead){
      const name=JSON.parse(String(options?.body)).params.name;
      if(faults.dropAck&&name==="workspace_commit")throw Error("Response lost");
      if(faults.corruptRead&&name==="workspace_read"){
        const envelope=JSON.parse(reply);
        envelope.result.structuredContent.payload="{}";
        return Response.json(envelope);
      }
    }
    return new Response(reply);
  };
  const request=async(path:string,body?:any,cookie="",status=200,native=true)=>{
    const res=await fetchLocal(endpoint+path,{method:body?"POST":"GET",
      headers:{"content-type":"application/json",cookie,...(native?{"X-BM-Client":"native"}:{})},
      body:body?JSON.stringify(body):undefined});
    const value=await res.json();
    assert.equal(res.status,status,path+" "+JSON.stringify(value).slice(0,150));
    return {value,cookie:res.headers.get("set-cookie")?.split(";")[0]||""};
  };
  const interruptWrite=async(path:string,body:object,cookie:string)=>{
    for(const fault of ["flush","dropAck"] as const){
      faults[fault]=true;
      try {await request(path,body,cookie,503);}
      finally {faults[fault]=false;}
    }
  };
  try {
    assert.equal(control.db.databaseName,dbName);
    await initialize(control.db);
    await control.db.collection("tenants").insertOne({id:"shop",name:"Shop",slug:"shop",brand:{},
      status:"active",plan:"Starter",features:{retail:true,events:true,commerce:true}});
    const password=randomUUID();
    for (const role of ["owner","cashier"])
      await control.db.collection("staff").insertOne({tenant_id:"shop",id:role,role,
        name:role,email:role+"@example.invalid",password:await hashPassword(password)});
    const login=(role:string,status=200)=>request("/login",{email:role+"@example.invalid",password},"",status);
    const owner=(await login("owner")).cookie;
    const staff=(await login("cashier")).cookie;
    await request("/data",undefined,owner,401,false);
    await request("/native/sheets",pair,staff,403);
    await request("/data",undefined,staff,409);
    await request("/native/sheets",pair,owner);
    await assert.rejects(call(pair,"other","workspace_pair"));
    await assert.rejects(call({...pair,key:"b".repeat(64)},"shop","workspace_read"));
    const manifest=(await request("/native/manifest",undefined,staff)).value;
    assert.equal(manifest.paired,true);
    assert.ok(!JSON.stringify(manifest).includes(pair.key));
    const operator=async (id:string,role:string,department:string)=>{
      await control.db.collection("staff").insertOne({tenant_id:"shop",id,role,department,
        name:id,email:id+"@example.invalid",password:await hashPassword(password)});
      return (await login(id)).cookie;
    };
    const secondStaff=await operator("other","cashier","grocery");
    const retailManager=await operator("manager","manager","grocery");
    const eventsManager=await operator("events","manager","events");
    await t.test("private manual bills survive an acknowledgement loss and enforce business and department access",async()=>{
      const draft={operation:randomUUID(),version:0,document:{
        title:"Invoice",customer:"Studio தமிழ்",address:"",date:"2026-12-01",due:"2026-12-31",
        currency:"INR",template:"Grid",notes:"",payment:"",
        items:[{label:"Frames किताब",quantity:2,price:5000,tax:10}]
      }};
      await request("/studio/bills",draft,staff,403);
      await interruptWrite("/studio/bills",draft,retailManager);
      const bill=(await request("/studio/bills",draft,retailManager)).value;
      assert.equal(bill.total,11000);
      assert.equal(bill.version,1);
      const rows=(await request("/studio/bills",undefined,owner)).value;
      assert.deepEqual(rows.map((row:any)=>row.id),[bill.id]);
      assert.deepEqual((await request("/studio/bills",undefined,eventsManager)).value,[]);
      const read=(cookie:string,token=bill.token)=>fetchLocal(
        endpoint+"/native/document/bill/"+encodeURIComponent(token),{headers:{"X-BM-Client":"native",cookie}});
      for(const cookie of [owner,retailManager]){
        await assertPrivatePdf(await read(cookie));
      }
      assert.equal((await read("")).status,401);
      assert.equal((await read(staff)).status,403);
      assert.equal((await read(eventsManager)).status,400);
      const {billToken}=await import("../server/digital");
      assert.equal((await read(owner,billToken("other",bill.id))).status,400);
      const edit={...draft,operation:randomUUID(),id:bill.id,version:1,
        document:{...draft.document,items:[{...draft.document.items[0],quantity:3}]}};
      await request("/studio/bills",edit,eventsManager,400);
      for(const fault of ["flush","dropAck"] as const){
        faults[fault]=true;
        try {await request("/studio/bills",edit,retailManager,503);}
        finally {faults[fault]=false;}
        const rows=(await request("/studio/bills",undefined,owner)).value;
        assert.equal(rows.length,1);
        assert.equal(rows[0].version,fault==="flush"?1:2);
      }
      for(let i=0;i<2;i++){
        const updated=(await request("/studio/bills",edit,retailManager)).value;
        assert.equal(updated.version,2);
        assert.equal(updated.total,16500);
      }
      await request("/studio/bills",{...edit,operation:randomUUID()},retailManager,400);
      for(const db of [site.db,control.db])assert.equal(await db.collection("bills").countDocuments(),0);
    });
    const earlier=await openSheet(pair,"shop");
    const product={name:"Coffee காபி कॉफ़ी",barcode:"A-1",sku:"A-1",stock:5,batch:"B1",unit:"ea",price:500,
      tax:0,category:"General",symbology:"code128",reorder:1};
    await request("/action/product",{id:randomUUID(),tenant:"shop",actor:"owner",input:product},owner);
    earlier.collection("audit").insertOne({tenant_id:"shop",id:randomUUID()});
    await assert.rejects(earlier.publish());
    const view=(await request("/data",undefined,staff)).value;
    assert.equal(view.products.length,1);
    const sale={id:randomUUID(),tenant:"shop",actor:"cashier",input:{
      items:[{product_id:view.products[0].id,qty:1}],payments:[{method:"Cash",amount:500}]}};
    await t.test("failed flush preserves the previous revision and lost acknowledgement retains one sale",async()=>{
      faults.flush=true;
      await request("/action/sale",sale,staff,503);
      faults.flush=false;
      const before=(await request("/data",undefined,owner)).value;
      assert.equal(before.sales.length,0);
      assert.equal(before.products[0].stock,5);
      faults.dropAck=true;
      await request("/action/sale",sale,staff,503);
      faults.dropAck=false;
      assert.equal((await request("/data",undefined,owner)).value.sales.length,1);
      faults.corruptRead=true;
      await request("/data",undefined,owner,503);
      faults.corruptRead=false;
    });
    const first=(await request("/action/sale",sale,staff)).value;
    const retry=(await request("/action/sale",sale,staff)).value;
    assert.equal(first.reference,retry.reference);
    const result=(await request("/data",undefined,owner)).value;
    assert.equal(result.products[0].stock,4);
    assert.equal(result.lots[0].quantity,4);
    assert.equal(result.sales.length,1);
    assert.equal(result.sales[0].cashier_id,"cashier");
    assert.equal(result.sales[0].cashier_role,"cashier");
    assert.equal(result.sales[0].cashier_department,"all");
    assert.equal(result.sales[0].items[0].qty,1);
    const receipt=(await request("/tokens/receipt/"+result.sales[0].id,undefined,staff)).value;
    const document=async(width:string,format="pdf",cookie=staff,token=receipt.token)=>{
      const url=endpoint+"/native/document/receipt/"+encodeURIComponent(token)+"?width="+width+"&format="+format;
      return fetchLocal(url,{headers:{"X-BM-Client":"native",cookie}});
    };
    assert.equal((await document("A4","pdf","")).status,401);
    const {seal}=await import("../server/crypto");
    const foreign=seal({t:"other",id:result.sales[0].id,p:"receipt",exp:Date.now()+60000});
    for(const format of ["pdf","escpos"]){
      const res=await document("58mm",format,owner,foreign);
      assert.equal(res.status,400);
      assert.match(res.headers.get("content-type")||"",/json/);
    }
    assert.equal((await document("A4","pdf",retailManager)).status,200);
    for(const denied of [secondStaff,eventsManager]){
      const res=await document("A4","pdf",denied);
      assert.equal(res.status,400);
      assert.match(res.headers.get("content-type")||"",/json/);
    }
    for(const width of ["58mm","80mm","A4"]){
      await assertPrivatePdf(await document(width,"pdf",width==="A4"?owner:staff));
      if(width==="A4")continue;
      const thermal=await document(width,"escpos");
      assert.equal(thermal.status,200);
      const bytes=Buffer.from(await thermal.arrayBuffer());
      assert.deepEqual([...bytes.subarray(0,2)],[27,64]);
      assert.deepEqual([...bytes.subarray(-3)],[29,86,0]);
      // The raw printer job stores the private receipt token in the QR,
      // without a public receipt URL. Check the actual size and data bytes.
      const data=Buffer.from(receipt.token);
      const qr=Buffer.from([29,40,107,3,0,49,67,width==="58mm"?3:4,
        29,40,107,(data.length+3)%256,Math.floor((data.length+3)/256),49,80,48,
        ...data,29,40,107,3,0,49,81,48]);
      assert.ok(bytes.includes(qr));
      assert.equal(bytes.indexOf(qr),bytes.lastIndexOf(qr));
      assert.ok(bytes.includes("INR 5.00"));
    }
    // Route historical reports through the same sheet as checkout. No secondary sale store.
    const {dayStart}=await import("../server/db");
    const history=await openSheet(pair,"shop");
    const old=dayStart(120);
    const date=new Date(+old+19800000).toISOString().slice(0,10);
    for(let i=0;i<51;i++){
      const id="past-"+String(i).padStart(2,"0");
      await history.collection("sales").insertOne({tenant_id:"shop",id,reference:id,
        channel:"Retail POS",created_at:old,total:500,credits:i?[]:[{
          created_at:dayStart().toISOString(),payments:[{method:"Cash",amount:40},{method:"Card",amount:10}]
        }]});
    }
    await history.publish();
    const range={from:date,through:date};
    await request("/native/report-history",range,staff,403);
    const page=(await request("/native/report-history",range,owner)).value;
    assert.equal(page.sales.length,50);
    const rest=(await request("/native/report-history",{...range,cursor:page.next},owner)).value;
    assert.deepEqual(rest.sales.map((r:any)=>r.id),["past-50"]);
    assert.equal(rest.next,null);
    const snap=(await request("/data",undefined,owner)).value;
    assert.equal(snap.sales.length,1);
    assert.deepEqual(Object.fromEntries(snap.lateCreditPayments.map((r:any)=>[r.method,r.amount])),{Cash:40,Card:10});
    // No register records should be written to either MongoDB, even on retry.
    const move={id:randomUUID(),tenant:"shop",actor:"owner",input:{
      product_id:view.products[0].id,lot:result.lots[0].id,location:"A2",quantity:3}};
    await request("/action/putAway",move,owner);
    await request("/action/putAway",move,owner);
    const changed=(await request("/data",undefined,owner)).value;
    assert.equal(changed.lots[0].bins.length,1);
    assert.equal(changed.lots[0].bins[0].quantity,3);
    const today=changed.products[0].stockDay;
    assert.match(today,/^\d{4}-\d\d-\d\d$/);
    const receive=async(batch:string,expiry:string,quantity:number)=>
      request("/action/receive",{id:randomUUID(),tenant:"shop",actor:"owner",
        input:{product_id:view.products[0].id,batch,expiry,quantity}},owner);
    await receive("Expired","2000-01-01",3);
    await receive("Use today",today,2);
    const register=(await request("/data",undefined,staff)).value;
    assert.equal(register.lots,undefined);
    assert.equal(register.products[0].stock,9);
    assert.equal(register.products[0].availableToday,6);
    assert.equal(register.products[0].availableTomorrow,4);
    await t.test("India midnight switches sellable stock without losing lots or exposing bins",async phase=>{
      // Advance the business clock while leaving real session and transport timers alone.
      let clock=Date.parse(today+"T18:29:59.999Z");
      phase.mock.method(Date,"now",()=>clock);
      const before=(await request("/data",undefined,staff)).value.products[0];
      assert.equal(before.stockDay,today);
      assert.equal(before.availableToday,6);
      clock++;
      const after=(await request("/data",undefined,staff)).value;
      const nextDay=new Date(clock+19800000).toISOString().slice(0,10);
      assert.notEqual(nextDay,today);
      assert.equal(after.products[0].stockDay,nextDay);
      assert.equal(after.products[0].availableToday,before.availableTomorrow);
      assert.equal(after.lots,undefined);
      const detail=(await request("/data",undefined,owner)).value;
      assert.equal(detail.lots.reduce((sum:number,l:any)=>sum+l.quantity,0),9);
      assert.equal(detail.lots.find((l:any)=>l.batch==="Use today").expiry,today);
      await request("/action/sale",{...sale,id:randomUUID(),input:{
        items:[{product_id:before.id,qty:5}],payments:[{method:"Cash",amount:2500}]}},staff,400);
    });
    const transfer={...move,id:randomUUID(),input:{...move.input,from:"A2",location:"B3",quantity:1}};
    await request("/action/putAway",transfer,owner);
    await request("/action/putAway",{...transfer,id:randomUUID(),input:{...transfer.input,quantity:3}},owner,400);
    const moved=(await request("/data",undefined,owner)).value.lots.find((l:any)=>l.id===move.input.lot);
    assert.deepEqual(moved.bins,[{location:"A2",quantity:2},{location:"B3",quantity:1}]);
    // The second sale is for the same item. Its lines, payment split and
    // refund allocation must never be taken from the first receipt.
    const items=[{product_id:view.products[0].id,qty:3}];
    const split={...sale,id:randomUUID(),input:{items,payments:[
      {method:"Cash",amount:400},{method:"Card",amount:1100}
    ]}};
    const second=(await request("/action/sale",split,staff)).value;
    const before=(await request("/data",undefined,owner)).value.sales;
    assert.equal(before.length,2);
    for(const [id,qty,amounts] of [[first.id,1,[500]],[second.id,3,[400,1100]]] as const){
      const row=before.find((s:any)=>s.id===id);
      assert.deepEqual(row.items.map((line:any)=>line.qty),[qty]);
      assert.deepEqual(row.payments.map((p:any)=>p.amount),amounts);
    }
    const partial={id:second.id,items:[{...items[0],qty:2}]};
    const quote=(await request("/native/return-quote",partial,owner)).value;
    assert.equal(quote.total,1000);
    const refund={tenant:"shop",actor:"owner",id:randomUUID(),
      input:{...partial,confirmed:true,amount:quote.total,revision:quote.revision}};
    await interruptWrite("/action/returnItems",refund,owner);
    await request("/action/returnItems",refund,owner);
    await request("/action/returnItems",refund,owner);
    const after=(await request("/data",undefined,owner)).value;
    assert.equal(after.products[0].stock,register.products[0].stock-1);
    assert.equal(after.sales.find((s:any)=>s.id===second.id).credits.length,1);
    assert.equal(after.sales.find((s:any)=>s.id===first.id).status,"Completed");
    const current={from:after.reportDay,through:after.reportDay};
    assert.deepEqual((await request("/native/report-history",current,owner)).value.sales,after.sales);
    // Two devices submit different operations for the last sellable units.
    const count=after.products[0].availableToday;
    assert.equal(count,5);
    const contenders=[["cashier",staff],["other",secondStaff]].map(([actor,cookie])=>({
      cookie,body:{actor,tenant:"shop",id:randomUUID(),input:{
        items:[{product_id:items[0].product_id,qty:count}],payments:[{method:"Cash",amount:count*500}]}}
    }));
    const tries=await Promise.all(contenders.map(({cookie,body})=>fetchLocal(endpoint+"/action/sale",{
      method:"POST",headers:{cookie,"X-BM-Client":"native","content-type":"application/json"},
      body:JSON.stringify(body)
    })));
    const winner=tries.findIndex(r=>r.status===200);
    assert.ok(winner>=0);
    // A stale sheet revision is retriable. A request after the write sees no stock.
    assert.ok([400,503].includes(tries[1-winner].status));
    const replay=await request("/action/sale",contenders[winner].body,contenders[winner].cookie);
    assert.equal(replay.value.id,(await tries[winner].json()).id);
    await request("/action/sale",contenders[1-winner].body,contenders[1-winner].cookie,400);
    const end=(await request("/data",undefined,owner)).value;
    assert.equal(end.sales.length,3);
    assert.equal(end.products[0].availableToday,0);
    assert.equal(end.products[0].stock,3); // Expired stock remains untouched.
    await t.test("a packer reconnects and retries a scan without duplicating stock or dispatch",async()=>{
      const packer=await operator("packer","packer","all");
      const item={id:randomUUID(),tenant:"shop",actor:"owner",
        input:{...product,name:"Packing sample",sku:"PACK-1",barcode:"PACK-1",stock:3}};
      await request("/action/product",item,owner);
      const itemId=(await request("/data",undefined,owner)).value.products.find((p:any)=>p.sku==="PACK-1").id;
      const order={id:randomUUID(),tenant:"shop",actor:"owner",input:{
        customer:"Sample buyer",address:"Collection desk",items:[{product_id:itemId,qty:2}]}};
      await interruptWrite("/action/newOrder",order,owner);
      for(let i=0;i<2;i++)await request("/action/newOrder",order,owner);
      const assigned=(await request("/data",undefined,packer)).value.orders;
      assert.equal(assigned.length,1);
      const tracking=assigned[0].tracking;
      const scan={id:randomUUID(),tenant:"shop",actor:"packer",input:{tracking,code:"PACK-1"}};
      await request("/action/pack",{...scan,input:{tracking,code:"A-1"}},packer,400);
      await request("/action/pack",{...scan,actor:"cashier"},staff,403);
      await interruptWrite("/action/pack",scan,packer);
      const expired=await control.db.collection("sessions").updateMany({user:"packer"},{$set:{expires:new Date(0)}});
      assert.equal(expired.modifiedCount,1);
      await request("/action/pack",scan,packer,401);
      const restored=(await login("packer")).cookie;
      assert.equal((await request("/action/pack",scan,restored)).value.done,false);
      const last={...scan,id:randomUUID()};
      for(let i=0;i<2;i++)assert.equal((await request("/action/pack",last,restored)).value.done,true);
      await request("/action/pack",{...scan,id:randomUUID()},restored,400);
      const sheet=await openSheet(pair,"shop");
      const orders=await sheet.collection("orders").find({tracking}).toArray();
      assert.equal(orders.length,1);
      assert.equal(orders[0].status,"Ready for dispatch");
      assert.deepEqual(orders[0].packed,{[itemId]:2});
      assert.equal((await sheet.collection("products").find({id:itemId}).toArray())[0].stock,1);
      assert.equal((await sheet.collection("outbox").find({kind:"Dispatch"}).toArray()).length,1);
      for(const db of [site.db,control.db])assert.equal(await db.collection("orders").countDocuments(),0);
    });
    await t.test("two offline gates reconcile one admission and reject stale ticket credentials",async()=>{
      const gateA=await operator("north","gate","events");
      const gateB=await operator("south","gate","events");
      const action=<T extends object>(actor:string,input:T)=>({id:randomUUID(),tenant:"shop",actor,input});
      const ends=Date.now()+3_600_000;
      const event=(await request("/action/event",action("owner",{
        name:"Show",venue:"Hall",starts_at:new Date(Date.now()-60_000).toISOString(),
        ends_at:new Date(ends).toISOString(),tiers:[{name:"Entry",price:0,capacity:4,group:1}]
      }),owner)).value.id;
      const issue=async(holder:string)=>(await request("/action/issue",action("owner",{
        event_id:event,tier:"Entry",holder
      }),owner)).value;
      const review=async(token:string,cookie=gateA,event_id=event)=>
        (await request("/verify-ticket",{token,event_id},cookie)).value;
      const pass=await issue("Guest");
      const input={event_id:event,token:pass.token,offlineAt:new Date().toISOString()};
      await request("/verify-ticket",input,staff,403);
      assert.equal((await review(pass.token,gateA,"other")).status,"invalid");
      assert.equal((await review(pass.token)).status,"review");
      assert.equal((await review(pass.number,gateB)).status,"review");
      const entries=[{cookie:gateA,body:action("north",{...input,gate:"North"})},
        {cookie:gateB,body:action("south",{...input,token:pass.number,gate:"South"})}];
      const attempts=await Promise.all(entries.map(async({cookie,body})=>{
        const res=await fetchLocal(endpoint+"/action/checkin",{method:"POST",
          headers:{cookie,"X-BM-Client":"native","content-type":"application/json"},
          body:JSON.stringify(body)});
        assert.ok([200,503].includes(res.status));
        return res.status===503?"retry":(await res.json()).status;
      }));
      assert.equal(attempts.filter(s=>s==="valid").length,1);
      const winner=attempts.indexOf("valid");
      const admitted=entries[winner],other=entries[1-winner];
      assert.ok(["duplicate","retry"].includes(attempts[1-winner]));
      assert.equal((await request("/action/checkin",admitted.body,admitted.cookie)).value.status,"valid");
      const rejected=(await request("/action/checkin",other.body,other.cookie)).value;
      assert.equal(rejected.status,"duplicate");
      assert.equal(rejected.gate,admitted.body.input.gate);
      assert.equal((await review(pass.token)).status,"duplicate");
      const used=(await request("/passlist/"+event,undefined,gateB)).value;
      assert.equal(used.length,1);
      assert.ok(used[0].used_at);
      assert.equal(used[0].gate,rejected.gate);

      // Apply the stored state of a transfer and a cancellation between
      // review and confirmation. Neither old credential can admit the guest.
      const moved=await issue("Original"),voided=await issue("Cancelled");
      for(const ticket of [moved,voided]) assert.equal((await review(ticket.token)).status,"review");
      const {seal,digest}=await import("../server/crypto");
      const {newCode,codeFields}=await import("../server/tickets");
      const newToken=seal({t:"shop",id:moved.id,p:"entry",exp:ends}),number=newCode();
      const amended=await openSheet(pair,"shop");
      await amended.collection("tickets").updateOne({id:moved.id},{
        $set:{holder:"New holder",digest:digest(newToken),...codeFields(number)}
      });
      await amended.collection("tickets").updateOne({id:voided.id},{$set:{voided_at:new Date()}});
      await amended.publish();
      for(const token of [moved.token,moved.number,voided.token,voided.number]){
        assert.equal((await review(token)).status,"invalid");
        const stale=action("north",{...input,token,gate:"North"});
        assert.equal((await request("/action/checkin",stale,gateA)).value.status,"invalid");
      }
      for(const token of [newToken,number])assert.equal((await review(token)).holder,"New holder");
      const list=(await request("/passlist/"+event,undefined,gateA)).value;
      assert.equal(list.length,2);
      assert.equal(list.filter((t:any)=>t.used_at).length,1);
      const entry=action("north",{...input,token:newToken,gate:"North"});
      await interruptWrite("/action/checkin",entry,gateA);
      await control.db.collection("sessions").updateMany({user:"north"},{$set:{expires:new Date(0)}});
      await request("/action/checkin",entry,gateA,401);
      const fresh=(await login("north")).cookie;
      assert.equal((await request("/action/checkin",entry,fresh)).value.status,"valid");
      assert.equal((await review(newToken,gateB)).status,"duplicate");
      const finalList=(await request("/passlist/"+event,undefined,fresh)).value;
      assert.equal(finalList.filter((t:any)=>t.used_at).length,2);
    });
    for (const db of [site.db,control.db])
      for (const name of ["sales","products","lots","payments","sale_lines","tickets","events"])
        assert.equal(await db.collection(name).countDocuments(),0);
    await t.test("weight, held carts, stock transfers and loyalty survive retries across two devices",async()=>{
      const op=(input:any,actor="owner")=>({id:randomUUID(),tenant:"shop",actor,input});
      const snapshot=async()=>(await request("/data",undefined,owner)).value;
      const retry=async(path:string,body:any,cookie=owner)=>{
        await interruptWrite(path,body,cookie);
        const committed=await request(path,body,cookie);
        assert.deepEqual((await request(path,body,cookie)).value,committed.value);
        return committed.value;
      };
      const sku="KG-SIM";
      await retry("/action/product",op({...product,sku,barcode:sku,price:10000,stock:3.5,unit:"kg",tax:500}));
      const view=await snapshot();
      const id=view.products.find((p:any)=>p.sku===sku).id;
      const lot=view.lots.find((l:any)=>l.product_id===id).id;
      const place=op({product_id:id,lot,location:"A",quantity:2.125});
      const move=op({product_id:id,lot,location:"B",from:"A",quantity:0.375});
      await retry("/action/putAway",place);
      await retry("/action/putAway",move);
      await request("/action/putAway",op({...move.input,quantity:1.751}),owner,400);
      await request("/action/putAway",op({...place.input,quantity:1.376}),owner,400);
      const readLot=async()=>(await snapshot()).lots.find((l:any)=>l.id===lot);
      assert.deepEqual((await readLot()).bins,[{location:"A",quantity:1.75},{location:"B",quantity:0.375}]);
      const items=[{product_id:id,qty:1.25}];
      await retry("/action/hold",op({name:"Weighed",items},"cashier"),staff);
      const held=(await snapshot()).holds.find((h:any)=>h.name==="Weighed");
      assert.deepEqual(held.items,items);
      const resumed=await retry("/action/resume",op({id:held.id},"cashier"),staff);
      assert.deepEqual(resumed.items,items);
      await request("/action/resume",op({id:held.id},"other"),secondStaff,400);
      await retry("/action/customer",op({name:"Loyal",phone:"9888880001"}));
      const member=async()=>(await snapshot()).customers.find((c:any)=>c.name==="Loyal");
      const cart=op({items,customer_id:(await member()).id,payments:[{method:"Cash",amount:13125}]},"cashier");
      const bill=await retry("/action/sale",cart,staff);
      const sold=await readLot();
      assert.equal(sold.quantity,2.25);
      assert.deepEqual(sold.bins,[{location:"A",quantity:0.5},{location:"B",quantity:0.375}]);
      assert.equal((await member()).points,131);
      const store=await openSheet(pair,"shop");
      for(const action of [place,move]){
        const rows=await store.collection("stock_movements").find({source:"putAway/"+action.id}).toArray();
        assert.equal(rows.length,1);
        assert.equal(rows[0].quantity,action.input.quantity);
      }
      await retry("/action/refund",op({id:bill.id}));
      assert.equal((await member()).points,0);
      assert.equal((await snapshot()).products.find((p:any)=>p.id===id).stock,3.5);
      assert.equal((await snapshot()).sales.find((s:any)=>s.id===bill.id).credits.length,1);
      await request("/action/refund",op({id:bill.id}),owner,400);

      await retry("/action/importProducts",op({rows:[
        {name:"Box",sku:"C-SIM",barcode:"C-SIM",price:22.75,stock:4},
        {name:"Bag",sku:"D-SIM",barcode:"D-SIM",price:10,stock:2}
      ]}));
      const box=(await snapshot()).products.find((p:any)=>p.sku==="C-SIM");
      assert.equal(box.price,2275);
      await retry("/action/receive",op({product_id:box.id,batch:"B2",expiry:null,quantity:1}));
      assert.equal((await snapshot()).products.find((p:any)=>p.id===box.id).stock,5);
      const invoice=await retry("/action/sale",op({items:[{product_id:box.id,qty:1}],
        payments:[{method:"Cash",amount:2275}]}));
      const note={id:invoice.id,product_id:box.id,confirmed:true,revision:0,
        taxable:100,amount:100,reason:"Corrected charge"};
      await retry("/action/debitNote",op(note));
      await request("/action/debitNote",op(note),owner,400);
      assert.equal((await snapshot()).sales.find((s:any)=>s.id===invoice.id).debits.length,1);

      const event=await retry("/action/event",op({name:"Retry event",venue:"Hall",
        starts_at:new Date(Date.now()-60000).toISOString(),ends_at:new Date(Date.now()+3600000).toISOString(),
        tiers:[{name:"Entry",price:0,capacity:10,group:1}]}));
      await retry("/action/issue",op({event_id:event.id,tier:"Entry",holder:"Test guest"}));
      const passList=async()=>(await request("/passlist/"+event.id,undefined,owner)).value;
      assert.equal((await passList()).length,1);
      await retry("/action/deleteEvent",op({event_id:event.id}));
      await retry("/action/restoreEvent",op({event_id:event.id}));
      assert.equal((await passList()).length,1);
      for(const db of [site.db,control.db])for(const name of ["customers","stock_movements","holds"])
        assert.equal(await db.collection(name).countDocuments(),0);
    });
    await t.test("two staff race for fractional unassigned stock and reconcile placement history",async()=>{
      const floor=await operator("floor-2","floor","grocery");
      const input={...product,sku:"BIN-RACE",barcode:"BIN-RACE",stock:1.5,unit:"kg"};
      await request("/action/product",{tenant:"shop",actor:"owner",id:randomUUID(),input},owner);
      const snapshot=async()=>(await request("/data",undefined,owner)).value;
      const data=await snapshot();
      const product_id=data.products.find((p:any)=>p.sku===input.sku).id;
      const lot=data.lots.find((l:any)=>l.product_id===product_id).id;
      const contenders=[["manager",retailManager],["floor-2",floor]].map(([actor,cookie])=>({
        cookie,body:{actor,tenant:"shop",id:randomUUID(),input:{product_id,lot,location:"Z",quantity:1.125}}}));
      const path="/action/putAway";
      const race=await Promise.all(contenders.map(({cookie,body})=>fetchLocal(endpoint+path,{
        method:"POST",headers:{cookie,"X-BM-Client":"native","content-type":"application/json"},body:JSON.stringify(body)})));
      const win=race.findIndex(r=>r.status===200);
      assert.ok(win>=0);
      assert.ok([400,503].includes(race[1-win].status));
      const winner=contenders[win],loser=contenders[1-win];
      await request(path,winner.body,winner.cookie);
      await request(path,loser.body,loser.cookie,400);
      const rest={...loser.body,id:randomUUID(),input:{product_id,lot,location:"A",quantity:0.375}};
      const move={...winner.body,id:randomUUID(),input:{...rest.input,from:"Z"}};
      for(const [body,cookie] of [[rest,loser.cookie],[move,winner.cookie]] as const)
        for(let n=0;n<3;n++)await request(path,body,cookie);
      const bins=(await snapshot()).lots.find((l:any)=>l.id===lot).bins;
      assert.deepEqual(bins,[{location:"Z",quantity:0.75},{location:"A",quantity:0.75}]);
      const sheet=await openSheet(pair,"shop");
      const rows=await sheet.collection("stock_movements").find({lot_id:lot}).toArray();
      assert.equal(rows.length,3);
      for(const body of [winner.body,rest,move]){
        const row=rows.find((r:any)=>r.source==="putAway/"+body.id);
        assert.equal(row?.actor,body.actor);
        assert.equal(row?.quantity,body.input.quantity);
        assert.equal(row?.to,body.input.location);
        assert.equal(row?.from,"from" in body.input ? body.input.from : "");
      }
    });
    await t.test("owner changes revoke both staff sessions and preserve the seller on earlier receipts",async()=>{
      const otherSession=(await login("cashier")).cookie;
      const edit={id:"cashier",action:"edit",role:"gate",department:"events",name:"New gate operator"};
      await request("/team/member",edit,otherSession,403);
      await request("/team/member",edit,retailManager,403);
      await request("/team/member",{...edit,id:"owner"},owner,400);
      await request("/team/member",{...edit,role:"owner"},owner,400);
      await request("/team/member",{...edit,department:"grocery"},owner,400);
      await control.db.collection("staff").insertOne({tenant_id:"another",id:"elsewhere",role:"cashier",
        name:"Outside",email:"outside@example.invalid",password:await hashPassword(randomUUID())});
      await request("/team/member",{...edit,id:"elsewhere"},owner,400);
      assert.equal((await control.db.collection("staff").findOne({tenant_id:"another",id:"elsewhere"}))?.role,"cashier");
      await request("/team/member",edit,owner);
      for(const cookie of [staff,otherSession])await request("/native/manifest",undefined,cookie,401);
      const next=(await login("cashier")).cookie;
      const operator=(await request("/native/manifest",undefined,next)).value;
      assert.equal(operator.role,"gate");
      assert.equal(operator.operator,edit.name);
      assert.equal(operator.actor,"cashier");
      await request("/action/sale",sale,next,403);
      assert.equal((await document("A4","pdf",next)).status,403);
      await request("/team/member",{id:"cashier",action:"remove",confirm:true},owner);
      await request("/data",undefined,next,401);
      await login("cashier",401);
      assert.equal((await document("A4","pdf",owner)).status,200);
      const history=(await request("/data",undefined,owner)).value.sales;
      const earlier=history.find((s:any)=>s.id===first.id);
      assert.equal(earlier.cashier_id,"cashier");
      assert.equal(earlier.cashier,"cashier");
      assert.equal(earlier.cashier_role,"cashier");
      assert.equal(earlier.cashier_department,"all");
    });
    await t.test("chunked snapshots survive readback and an oversized write cannot replace them",async()=>{
      const store=await openSheet(pair,"shop");
      const record={tenant_id:"shop",id:randomUUID(),subject:"₹📦".repeat(1024*1024)};
      await store.collection("audit").insertOne(record);
      await store.publish();
      const restored=await openSheet(pair,"shop");
      const match=async (sheet:SheetStore)=>(await sheet.collection("audit").find({id:record.id}).toArray())[0];
      assert.ok((await match(restored))?.subject===record.subject);
      const rejectedId=randomUUID();
      await restored.collection("audit").insertOne({...record,id:rejectedId,subject:"x".repeat(2*1024*1024)});
      await assert.rejects(restored.publish());
      const previous=await openSheet(pair,"shop");
      assert.ok((await match(previous))?.subject===record.subject);
      assert.equal((await previous.collection("audit").find({id:rejectedId}).toArray()).length,0);
      assert.equal((await previous.collection("sales").find({id:replay.value.id}).toArray()).length,1);
    });
    assert.throws(()=>new SheetStore("shop",{products:[{tenant_id:"other"}]},async()=>{}));
  } finally {
    globalThis.fetch=fetchLocal;
    server.close();
    if(control.db.databaseName===dbName)await control.db.dropDatabase();
    if(site.db.databaseName.startsWith("lenlu_test_"))await site.db.dropDatabase();
    await control.client.close();await site.client.close();
  }
});

test("sheet lookups group only matching event tickets and leave empty events empty",async()=>{
  const events=["one","two","empty"].map(id=>({tenant_id:"shop",id}));
  const tickets=["one","two","two","two"].map((event_id,i)=>({
    id:String(i),tenant_id:"shop",digest:String(i),event_id,admit:i+1,voided_at:i===3?"2026-01-01":null,
  }));
  const store=new SheetStore("shop",{events,tickets},async()=>assert.fail("Read-only query"));
  const result=await store.collection("events").aggregate([{
    $lookup:{from:"tickets",localField:"id",foreignField:"event_id",let:{tenant:"$tenant_id"},
      pipeline:[{$match:{voided_at:null,$expr:{$eq:["$tenant_id","$$tenant"]}}},
        {$group:{_id:null,admit:{$sum:"$admit"}}}],as:"sold"}
  }]).toArray();
  assert.deepEqual(result.map(row=>row.sold),[[{_id:null,admit:1}],[{_id:null,admit:5}],[]]);
});
