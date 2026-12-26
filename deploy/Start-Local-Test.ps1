#requires -Version 7.0
# Local-only simulated workspace. No Google credentials or external service needed.
[CmdletBinding()]
param([switch]$Check, [string]$MongoD='mongod.exe')
$ErrorActionPreference='Stop'
$repo=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$mongo=(Get-Command -Name $MongoD -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
$folder=if($Check){'smoke-test'}else{'local-demo'}
$state=Join-Path $repo ".data/bm-local/$folder"
$dbPath=Join-Path $state 'database'
if(!(Test-Path -LiteralPath "$repo/deploy/stage-sheets.ts") -or !(Test-Path -LiteralPath "$repo/node_modules/tsx")){
    throw 'Run this from the BM checkout with the Node dependencies installed.'
}
$node=(Get-Command node.exe).Source
foreach($port in 37481,37128){
    if([Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners().Port -contains $port){
        throw "Local port $port is busy. Close the previous test session first."
    }
}
if(!$Check){
    Write-Host "Lenlu BM Local Test | Simulated Sheets | Synthetic records only"
    Write-Host 'This resets only the three local demo passwords and ends their earlier sessions.'
    $value=Read-Host 'Choose a disposable demo password (12 or more characters)' -AsSecureString
    if($value.Length -lt 12){throw 'Use at least 12 characters.'}
    $password=[Net.NetworkCredential]::new('', $value).Password
    $value.Dispose()
}
[void](New-Item -ItemType Directory -Path $dbPath -Force)
$database=$null
$web=$null
Push-Location -LiteralPath $repo
try {
    $database=Start-Process -FilePath $mongo -WindowStyle Hidden -PassThru -ArgumentList @(
        '--bind_ip','127.0.0.1','--port','37481','--replSet','bmtest','--dbpath',('"'+$dbPath+'"'),
        '--logpath',('"'+(Join-Path $state 'mongo.log')+'"'),'--logappend')
    $control=@'
import { MongoClient } from "mongodb";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
const [mode,pid,folder]=process.argv.slice(1);
const client=new MongoClient("mongodb://127.0.0.1:37481/?directConnection=true",{serverSelectionTimeoutMS:15000});
try{
  const db=client.db("admin");
  const {parsed}=await db.command({getCmdLineOpts:1});
  const status=await db.command({serverStatus:1});
  if(status.pid!==Number(pid)||parsed.replication.replSet!=="bmtest"||
     resolve(parsed.storage.dbPath)!==resolve(folder)||parsed.net.bindIp!=="127.0.0.1")
     throw Error("This process does not own the local test database");
  if(mode==="stop"){
    try{await db.command({shutdown:1,force:true})}
    catch(e){if(e.name!=="MongoNetworkError")throw e}
  }else{
    const hello=await db.command({hello:1});
    if(!hello.setName)await db.command({replSetInitiate:{_id:"bmtest",members:[{_id:0,host:"127.0.0.1:37481"}]}});
    let ready=false;
    for(let i=0;i<90;i++){
      const h=await db.command({hello:1});
      if(h.isWritablePrimary&&h.setName==="bmtest"&&h.hosts.length===1&&h.hosts[0]==="127.0.0.1:37481"){ready=true;break}
      await sleep(400);
    }
    if(!ready)throw Error("Local replica not ready");
  }
}finally{await client.close()}
'@
    & $node --input-type=module -e $control start $database.Id $dbPath
    if($LASTEXITCODE){throw 'Local database check failed.'}
    if($Check){
        & $node --import tsx tests/stage-restart.mjs $database.Id $state
        if($LASTEXITCODE){throw 'Local restart and reconciliation failed.'}
        return
    }
    $info=[Diagnostics.ProcessStartInfo]::new($node)
    $info.UseShellExecute=$false
    $info.WorkingDirectory=$repo
    $info.CreateNoWindow=$true
    $info.RedirectStandardInput=$true
    $info.RedirectStandardOutput=$true
    $info.Environment['BM_STAGE_CONSOLE']='pipe'
    $info.Environment['BM_STAGE_PASSWORD']=$password
    $info.Environment['BM_STAGE_DIR']=$state
    foreach($arg in '--import','tsx','deploy/stage-workspace.ts','--simulate-sheets'){$info.ArgumentList.Add($arg)}
    $web=[Diagnostics.Process]::Start($info)
    $info.Environment.Remove('BM_STAGE_PASSWORD') | Out-Null
    $password=$null
    do {
        $line=$web.StandardOutput.ReadLineAsync()
        if(!$line.Wait(60000) -or $null -eq $line.Result){throw 'The local simulator could not start.'}
    } until($line.Result.StartsWith('Local test workspace ready'))
    $ready=$false
    for($i=0;$i -lt 100;$i++){
        if($web.HasExited){throw 'Staging server stopped. Check the local dependencies and replica set.'}
        try{
            $result=Invoke-RestMethod -Uri 'http://127.0.0.1:37128/api/native/ready' -Headers @{'X-BM-Client'='native'} -TimeoutSec 2 -MaximumRedirection 0
            if($result.storage -eq 'sheets' -and $result.schema -eq 1){$ready=$true;break}
        }catch{Start-Sleep -Milliseconds 300}
    }
    if(!$ready){throw 'Local workspace readiness failed.'}
    Write-Host 'Local test ready on 127.0.0.1 port 37128. Google is disconnected.'
    if(!$Check){
        Write-Host 'Open Lenlu BM (Local Test) and sign in with your demo password.'
        Write-Host 'owner@example.invalid | cashier@example.invalid | floor@example.invalid'
        [void](Read-Host 'Leave this window open. Press Enter after closing the app to stop the simulator')
    }
} finally {
    if($web -and !$web.HasExited){
        $web.StandardInput.WriteLine('stop')
        if(!$web.WaitForExit(12000)){$web.Kill(); $web.WaitForExit()}
    }
    if($database -and !$database.HasExited -and $control){
        & $node --input-type=module -e $control stop $database.Id $dbPath
        if(!$database.WaitForExit(15000)){Write-Warning 'The local database is still stopping.'}
    }
    Pop-Location
}
