// A process-local stand-in for Apps Script, used only by stage-workspace.ts.
// The real .gs handles authorization, revision changes, and table encoding.
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";
import { protect, reveal } from "../server/crypto";

type SheetState = { props:Record<string,string>; tabs:Record<string,unknown[][]> };
export function simulateSheet(dir:string) {
  if (process.env.NODE_ENV!=="test" || process.env.BM_CONTROL_DB!=="lenlu_bm_control_simtest")
    throw Error("The simulator requires its own test directory");
  const path=resolve(dir,"simulated-sheet.bm");
  const url="https://script.google.com/macros/s/local_simulation_only_0000/exec";
  const state:SheetState=existsSync(path)?JSON.parse(reveal(readFileSync(path,"utf8"))):
    {props:{key:randomBytes(32).toString("hex"),book:"local"},tabs:{}};
  function persist(){
    const next=path+"."+randomUUID();
    writeFileSync(next,protect(JSON.stringify(state)),{flag:"wx",mode:0o600});
    renameSync(next,path);
  }
  if(!existsSync(path))persist();
  function sheet(name:string){
    if(!["BM A","BM B"].includes(name))throw Error("Unknown sheet");
    return {
      clearContents:()=>{state.tabs[name]=[]},
      getMaxRows:()=>Number.MAX_SAFE_INTEGER,
      getLastRow:()=>state.tabs[name].length,
      getRange:()=>({getValues:()=>state.tabs[name],setValues:(rows:unknown[][])=>{state.tabs[name]=rows}})
    };
  }
  const post=runInNewContext(readFileSync(new URL("../native/Lenlu-BM-Workspace.gs",import.meta.url),"utf8")+"\ndoPost",{
    PropertiesService:{getScriptProperties:()=>({
      getProperty:(k:string)=>state.props[k],
      setProperty:(k:string,v:string)=>{
        const prior=state.props[k];state.props[k]=v;
        try{persist()}catch(e){state.props[k]=prior;throw e}
      }
    })},
    SpreadsheetApp:{openById:()=>({
      getSheetByName:(name:string)=>state.tabs[name]?sheet(name):null,
      insertSheet:(name:string)=>{state.tabs[name]=[];return sheet(name)}
    }),flush:()=>{}},
    LockService:{getScriptLock:()=>({waitLock:()=>{},hasLock:()=>true,releaseLock:()=>{}})},
    ContentService:{MimeType:{JSON:"json"},createTextOutput:(s:string)=>({setMimeType:()=>s})}
  });
  // Synchronous doPost completes before the next request. Reject other
  // destinations so a test pairing cannot fall through to a live spreadsheet.
  const localFetch=globalThis.fetch;
  globalThis.fetch=async (target,options)=>{
    if(target!==url || options?.method!=="POST")throw Error("External fetch disabled in simulation");
    return new Response(post({postData:{contents:options.body}}));
  };
  return async (password:string)=>{
    const api=async (path:string,body:object,cookie="")=>{
      const response=await localFetch("http://127.0.0.1:37128/api/"+path,{
        method:"POST",redirect:"error",headers:{"Content-Type":"application/json","X-BM-Client":"native",cookie},
        body:JSON.stringify(body)
      });
      if(!response.ok)throw Error("Local simulation failed at "+path+" ("+response.status+")");
      await response.arrayBuffer();
      return response.headers.get("set-cookie")?.split(";")[0]||"";
    };
    const cookie=await api("login",{email:"owner@example.invalid",password});
    try{await api("native/sheets",{url,key:state.props.key},cookie)}
    finally{await api("logout",{},cookie)}
  };
}
