import {test} from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {nextBatch,targets,batchFromHistory} from "./release-batch.mjs";
const commits=Array.from({length:10},(_,i)=>(i+1).toString(16).padStart(40,"0"));
const evaluate=(n,receipts=[])=>nextBatch({approved:true,baselineVersion:"1.0.8",commits:commits.slice(0,n),receipts});
const proof=(index,version)=>{
  const source=commits[index];
  return {source,version,channel:"stable",downloadsVerified:true,
    assets:targets.map(target=>({target,source,version,signatureVerified:true,provenanceVerified:true,sha256:"1".repeat(64)}))};
};
test("approval, five commit boundary, retry, monotone version and carry",()=>{
  assert.deepEqual(nextBatch({approved:false}),{state:"hold"});
  assert.equal(evaluate(4).state,"develop");
  const fifth={state:"release-required",source:commits[4],version:"1.0.9",blockNext:true};
  assert.deepEqual(evaluate(5),fifth);
  assert.deepEqual(evaluate(5),fifth);
  assert.throws(()=>evaluate(6),/Freeze/);
  const first=proof(4,"1.0.9");
  assert.equal(evaluate(6,[first]).count,1);
  assert.equal(evaluate(10,[first]).version,"1.1.0");
  assert.equal(evaluate(10,[first,proof(9,"1.1.0")]).count,0);
});
test("reject partial, unsigned, mismatched, draft, skipped, duplicate and unverified releases",()=>{
  assert.equal(new Set(targets).size,12);
  for (const change of [
    p=>p.assets.pop(),p=>p.assets[1]=p.assets[0],p=>p.channel="draft",
    p=>p.source=commits[5],p=>p.version="1.1.0",p=>p.assets[0].signatureVerified=false,
    p=>p.assets[0].version="1.0.8",p=>p.assets[0].sha256="",p=>p.assets[0].source=commits[6],
    p=>p.assets[0].provenanceVerified=false,p=>p.downloadsVerified=false
  ]) {
    const p=proof(4,"1.0.9");change(p);
    assert.throws(()=>evaluate(6,[p]),/Incomplete/);
  }
});

test("an actual checkout must match its approved head and baseline",()=>{
  const head=execFileSync("git",["rev-parse","HEAD"],{encoding:"utf8"}).trim();
  const start={approved:true,baseline:head,head,baselineVersion:"1.0.8",receipts:[]};
  assert.deepEqual(batchFromHistory({approved:false}),{state:"hold"});
  assert.equal(batchFromHistory(start).count,0);
  assert.throws(()=>batchFromHistory({...start,baseline:"0".repeat(40)}),/Freeze/);
  assert.throws(()=>batchFromHistory({...start,head:"0".repeat(40)}),/Source differs/);
  assert.throws(()=>batchFromHistory({...start,baseline:"HEAD~1"}),/Expected/);
});
