import { randomUUID } from 'node:crypto';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import { resolve } from 'node:path';
import { MongoClient } from 'mongodb';
import assert from 'node:assert/strict';

// Invoke via deploy/Start-Local-Test.ps1 -Check with its own test replica.
const [, , pid, parent] = process.argv;
const dir=resolve('.data/bm-local/smoke-test');
assert.ok(pid && parent && dir===resolve(parent),'Launch with -Check');
const mongo=new MongoClient('mongodb://127.0.0.1:37481/?directConnection=true',{serverSelectionTimeoutMS:5000});
try{
 const db=mongo.db('admin');
 const {parsed}=await db.command({getCmdLineOpts:1});
 assert.equal((await db.command({serverStatus:1})).pid,Number(pid));
 assert.equal(parsed.replication.replSet,'bmtest');
 assert.equal(resolve(parsed.storage.dbPath),resolve(dir,'database'));
} finally {await mongo.close()}
const password=randomUUID();
const args=['--import','tsx','deploy/stage-workspace.ts','--simulate-sheets'];
const code='DEMO-'+Date.now();
let sale;
for(let i=0;i<2;i++){
 const proc=spawn(process.execPath,args,{stdio:['pipe','pipe','inherit'],windowsHide:true,env:{...process.env,BM_STAGE_CONSOLE:'pipe',BM_STAGE_DIR:dir,BM_STAGE_PASSWORD:password}});
 try{
 await new Promise((resolve,reject)=>{
   const timeout=setTimeout(()=>reject(Error('Server readiness timed out')),45000);
   proc.stdout.on('data',b=>{if(String(b).includes('ready on port')){clearTimeout(timeout);resolve()}});
   proc.on('exit',()=>{clearTimeout(timeout);reject(Error('Server startup failed'))})
 });
 async function call(path,cookie='',body){
   const r=await fetch('http://127.0.0.1:37128/api/'+path,{headers:{'X-BM-Client':'native',cookie,'content-type':'application/json'},redirect:'error',method:body?'POST':'GET',body:body?JSON.stringify(body):undefined});
   const data=await r.json();if(!r.ok)throw Error(path+' failed '+r.status+' '+data.error?.slice(0,90));
   return path==='login'?r.headers.get('set-cookie').split(';')[0]:data;
 }
 const login=role=>call('login','',{email:role+'@example.invalid',password});
 const owner=await login('owner'), cashier=await login('cashier'),floor=await login('floor');
 assert.equal((await call('native/manifest',owner)).paired,true);
 if(!i){
   await call('action/product',owner,{tenant:'stage-shop',id:randomUUID(),actor:'owner',input:{name:'Demo coffee',barcode:code,sku:code,stock:8,batch:'D1',unit:'ea',price:500,tax:0,category:'General',symbology:'code128',reorder:1}});
   const product=(await call('data',cashier)).products.find(p=>p.sku===code);
   sale={id:randomUUID(),tenant:'stage-shop',actor:'cashier',input:{items:[{product_id:product.id,qty:1}],payments:[{method:'Cash',amount:500}]}};
 }
 const bill=await call('action/sale',cashier,sale);
 const data=await call('data',owner);
 assert.equal(data.sales.filter(s=>s.reference===bill.reference).length,1);
 assert.equal((await call('data',floor)).products.find(s=>s.sku===code).stock,7);
 console.log(i?'Simulator restart, duplicate suppression and shared stock passed':'Local simulator pairing, sale, floor stock and owner receipt passed');
 } finally {
   if(proc.exitCode===null && proc.signalCode===null){
     const exit=once(proc,'exit');
     const timer=setTimeout(()=>proc.kill(),15000);
     proc.stdin.end('stop\n');
     try{assert.equal((await exit)[0],0,'Test server exited unexpectedly')}finally{clearTimeout(timer)}
   }
 }
}
