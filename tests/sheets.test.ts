import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { once } from "node:events";
import { SheetStore } from "../server/sheetStore";

// Run the actual connector in an isolated stand-in for the Apps Script globals.
function connector(key:string) {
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
    SpreadsheetApp:{openById:()=>book,flush:()=>{}},
    LockService:{getScriptLock:()=>({waitLock:()=>{},hasLock:()=>true,releaseLock:()=>{}})},
    ContentService:{MimeType:{JSON:"json"},createTextOutput:(text:string)=>({setMimeType:()=>text})}
  });
}

test("owner pairing isolates staff, handles concurrent changes, and never mirrors sales to Mongo", async () => {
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
  const post=connector(pair.key);
  globalThis.fetch=async (input,options)=>{
    assert.equal(input,pair.url);
    return new Response(post({postData:{contents:options?.body}}));
  };
  const request=async(path:string,body?:any,cookie="",status=200,native=true)=>{
    const res=await fetchLocal(endpoint+path,{method:body?"POST":"GET",
      headers:{"content-type":"application/json",cookie,...(native?{"X-BM-Client":"native"}:{})},
      body:body?JSON.stringify(body):undefined});
    const value=await res.json();
    assert.equal(res.status,status,path+" "+JSON.stringify(value).slice(0,150));
    return {value,cookie:res.headers.get("set-cookie")?.split(";")[0]||""};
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
    const earlier=await openSheet(pair,"shop");
    const product={name:"Coffee",barcode:"A-1",sku:"A-1",stock:5,batch:"B1",unit:"ea",price:500,
      tax:0,category:"General",symbology:"code128",reorder:1};
    await request("/action/product",{id:randomUUID(),tenant:"shop",actor:"owner",input:product},owner);
    earlier.collection("audit").insertOne({tenant_id:"shop",id:randomUUID()});
    await assert.rejects(earlier.publish());
    const view=(await request("/data",undefined,staff)).value;
    assert.equal(view.products.length,1);
    const sale={id:randomUUID(),tenant:"shop",actor:"cashier",input:{
      items:[{product_id:view.products[0].id,qty:1}],payments:[{method:"Cash",amount:500}]}};
    const first=(await request("/action/sale",sale,staff)).value;
    const retry=(await request("/action/sale",sale,staff)).value;
    assert.equal(first.reference,retry.reference);
    const result=(await request("/data",undefined,owner)).value;
    assert.equal(result.products[0].stock,4);
    assert.equal(result.lots[0].quantity,4);
    assert.equal(result.sales.length,1);
    assert.equal(result.sales[0].cashier_id,"cashier");
    assert.equal(result.sales[0].items[0].qty,1);
    for (const db of [site.db,control.db])
      for (const name of ["sales","products","lots","payments","sale_lines"])
        assert.equal(await db.collection(name).countDocuments(),0);
    await request("/team/member",{id:"cashier",action:"remove",confirm:true},owner);
    await request("/data",undefined,staff,401);
    await login("cashier",401);
    assert.throws(()=>new SheetStore("shop",{products:[{tenant_id:"other"}]},async()=>{}));
  } finally {
    globalThis.fetch=fetchLocal;
    server.close();
    if(control.db.databaseName===dbName)await control.db.dropDatabase();
    if(site.db.databaseName.startsWith("lenlu_test_"))await site.db.dropDatabase();
    await control.client.close();await site.client.close();
  }
});
