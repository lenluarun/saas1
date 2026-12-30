// Evaluate protected-branch history in first-parent order from the agreed
// production baseline. A trusted release verifier must supply the receipts.
// This module has no signing keys, remote write access or publishing side effects.
import {execFileSync} from "node:child_process";
import {releaseVersion} from "./version.mjs";
export const targets = ["cloud","local"].flatMap(edition =>
  ["windows-x64","linux-x64","macos-arm64","macos-x64","android-arm64","ios-arm64"]
    .map(platform => edition+"-"+platform));
const sha = /^[a-f0-9]{40}$/;

// Accept the protected baseline only if it is actually on the checked-out
// first-parent chain. A shallow boundary before the baseline blocks the check.
export function batchFromHistory({approved,baseline,baselineVersion,head,receipts},cwd=process.cwd()) {
  if (approved !== true) return {state:"hold"};
  if (!sha.test(baseline) || !sha.test(head) || !Array.isArray(receipts))
    throw Error("Expected the baseline, source revision and verified release history");
  const history=execFileSync("git",["--no-replace-objects","rev-list","--first-parent",
    "--max-count="+(receipts.length*5+7),"HEAD"],{
    cwd,encoding:"utf8",env:{...process.env,GIT_NO_LAZY_FETCH:"1"}
  }).trim().split(/\r?\n/);
  if (history[0]!==head) throw Error("Source differs from the checked-out revision");
  const end=history.indexOf(baseline);
  if (end<0) throw Error("Freeze. Missing first-parent baseline or unpublished batch");
  return nextBatch({approved,baselineVersion,commits:history.slice(0,end).reverse(),receipts});
}

export function nextBatch({approved, baselineVersion, commits, receipts}) {
  if (approved !== true) return {state:"hold"};
  if (!/^[1-9]\d{0,7}\.\d\.\d$/.test(baselineVersion) ||
      !Array.isArray(commits) || !Array.isArray(receipts) ||
      commits.some(id=>!sha.test(id)) || new Set(commits).size!==commits.length)
    throw Error("Invalid production history");
  let code=Number(baselineVersion.replaceAll(".",""));
  for(let index=0;index<receipts.length;index++){
    const source=commits[index*5+4], proof=receipts[index];
    const version=releaseVersion(++code-100);
    const assets=proof?.assets;
    if(!source || !proof || proof.source!==source || proof.version!==version || proof.channel!=="stable" ||
       proof.downloadsVerified!==true || !Array.isArray(assets) || assets.length!==targets.length ||
       !targets.every(target=>assets.some(a=>a.target===target && a.source===source &&
         a.version===version && a.signatureVerified===true && a.provenanceVerified===true &&
         /^[a-f0-9]{64}$/.test(a.sha256))))
      throw Error("Incomplete signed release. Stop and reconcile batch "+(index+1));
  }
  const pending=commits.slice(receipts.length*5);
  if(pending.length>5)throw Error("Unpublished fifth commit "+pending[4]+". Freeze and recover in order.");
  const version=releaseVersion(code-99);
  return pending.length===5 ?
    {state:"release-required",source:pending[4],version,blockNext:true} :
    {state:"develop",count:pending.length,version,blockNext:false};
}
