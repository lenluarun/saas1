import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {randomUUID} from "node:crypto";
import {runInNewContext} from "node:vm";
export function simulate(input){
  const properties=new Map([["exportKey",input.key],["book","test"]]);
  const tabs=new Map();
  let locked=false;
  const script={
    PropertiesService:{getScriptProperties:()=>({
      getProperty:key=>properties.get(key),setProperty:(key,value)=>properties.set(key,value)
    })},
    SpreadsheetApp:{openById(key){
      assert.equal(key,"test");
      return {getSheetByName:name=>tabs.get(name),insertSheet(name){
        const tab={rows:[],getLastRow(){return this.rows.length},getMaxRows(){return 5001},
          getRange(){return {setNumberFormat(fmt){assert.equal(fmt,"@");return this},setValues(values){tab.rows=values}}}};
        tabs.set(name,tab);return tab;
      }};
    },flush(){}},
    LockService:{getScriptLock:()=>({waitLock(){locked=true},hasLock:()=>locked,releaseLock(){locked=false}})},
    ContentService:{MimeType:{JSON:"application/json"},createTextOutput:value=>({setMimeType:()=>JSON.parse(value)})}
  };
  runInNewContext(readFileSync(new URL("../native/Lenlu-BM-Export.gs",import.meta.url),"utf8"),script);
  const send=body=>script.doPost({postData:{contents:JSON.stringify(body)}});
  assert.equal(send({...input,key:"wrong"}).ok,false);
  assert.equal(send({...input,rows:[["bad"]]}).ok,false);
  assert.equal(tabs.size,0);
  assert.deepEqual(send(input),{ok:true,id:input.id,count:input.rows.length-1});
  assert.equal(send(input).ok,false);
  assert.equal(send({...input,id:randomUUID(),workspace:"d".repeat(64)}).ok,false);
  assert.equal(tabs.size,1);
  const result=Array.from(tabs.values())[0].rows;
  for(let i=0;i<input.rows.length;i++)for(let j=0;j<input.rows[i].length;j++){
    const v=input.rows[i][j];assert.equal(result[i][j],v?"'"+v:"");
  }
  assert.equal(locked,false);
}
if(process.env.BM_SIMULATED_SHEET){
  test("native form payload with mock spreadsheet",()=>{
    simulate(JSON.parse(readFileSync(process.env.BM_SIMULATED_SHEET,"utf8")));
  });
}
for(const edition of ["cloud","local"])for(const kind of ["Bills","Inventory"]){
  test(edition+" "+kind+" consented spreadsheet snapshot, safe cells, replay and isolation",()=>{
    const row=["=1+1","@bad","\t+2","-0","001",""];
    if(kind==="Inventory")row.push("01","00");
    simulate({key:"e".repeat(64),id:randomUUID(),workspace:"f".repeat(64),edition,kind,rows:[row,row]});
  });
}
