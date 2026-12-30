# Exercise the actual per-user candidate only on a fresh GitHub-hosted Windows runner.
param([Parameter(Mandatory)][ValidatePattern('^[1-9]\d{0,7}\.\d\.\d$')][string]$Version,
      [string]$Publisher,[string]$SignedAppHash)
$ErrorActionPreference='Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows') { throw 'Use an isolated Windows runner' }
$edition=$env:BM_EDITION
if($edition -cnotin @('cloud','local')){throw 'Choose a native edition'}
$title=$edition.Substring(0,1).ToUpperInvariant()+$edition.Substring(1)
$name="Lenlu-BM-$edition-$Version-Windows-x64-Setup.exe"
. "$PSScriptRoot/windows-signature.ps1"
if ($Publisher -or $SignedAppHash) {
    if (!$Publisher -or $SignedAppHash -notmatch '^[0-9a-f]{64}$') {throw 'Expected publisher and signed application digest'}
    $setup=(Resolve-Path -LiteralPath "out/$name").Path
    Assert-BmSignature -File $setup -Publisher $Publisher
    $expectedApp=$SignedAppHash
} else {
    $setup=(Resolve-Path -LiteralPath "out/Inspection-$name").Path
    if ((Get-AuthenticodeSignature -LiteralPath $setup).Status -ne 'NotSigned') { throw 'Expected an unsigned inspection installer' }
    $expectedApp=(Get-FileHash 'build/LenluBM.exe').Hash
}
$root=Join-Path $env:LOCALAPPDATA "Programs\Lenlu Groups\Lenlu BM $title"
$app=Join-Path $root 'LenluBM.exe'
$link=Join-Path ([Environment]::GetFolderPath('Programs')) "Lenlu BM $title.lnk"
$desk=Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) "Lenlu BM $title.lnk"
foreach ($file in $root,$desk,$link) { if (Test-Path -LiteralPath $file) {throw 'Expected a clean profile'} }
$terms=[IO.File]::ReadAllText("$PSScriptRoot/../terms.txt").Replace("`r`n","`n")
$hash=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($terms)))
$flags="/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP-"
$accepted="$flags /TASKS=desktopicon /AcceptLicense=$hash"
$env:PATH="$env:WINDIR\System32;$env:WINDIR"
function Invoke-CheckedProcess([string]$Name,[string]$File,[string]$Options,[bool]$ExpectSuccess=$true) {
    $proc=Start-Process -WindowStyle Hidden -FilePath $File -ArgumentList $Options -PassThru
    if (!$proc.WaitForExit(150000)) { $proc.Kill(); throw "$Name timed out" }
    if (($proc.ExitCode -eq 0) -ne $ExpectSuccess) { throw "$Name returned $($proc.ExitCode)" }
    Write-Host "Passed $Name"
}
Invoke-CheckedProcess 'Reject missing acceptance' $setup $flags $false
Invoke-CheckedProcess 'Reject wrong terms' $setup "$flags /AcceptLicense=incorrect" $false
if (Test-Path -LiteralPath $app) { throw 'Setup proceeded without consent' }
Invoke-CheckedProcess 'First installation' $setup $accepted
$shell=New-Object -ComObject WScript.Shell
foreach ($item in $link,$desk) {
    if (!(Test-Path -LiteralPath $item) -or $shell.CreateShortcut($item).TargetPath -ne $app) { throw 'Shortcut target failed' }
}
if ((Get-Content "$root/version.txt" -Raw).Trim() -ne $Version -or (Get-FileHash "$root/terms.txt").Hash -ne $hash) {throw 'Invalid installed version or terms'}
function Confirm-InstalledApp {
    if ((Get-FileHash -LiteralPath $app).Hash -ne $expectedApp) {throw 'Installed executable differs from build'}
    if ($Publisher) { Assert-BmSignature -File $app -Publisher $Publisher }
}
Confirm-InstalledApp
if ($shell.CreateShortcut($link).Arguments) {throw 'Unexpected workspace shortcut arguments'}
Invoke-CheckedProcess 'Installed native edition' $app "--verify-edition $edition"
Invoke-CheckedProcess 'Installed startup and TLS' $app '--verify-ogd'
$plugin=Join-Path $root 'platforms\qwindows.dll'
$expected=(Get-FileHash $plugin).Hash
Remove-Item -LiteralPath $plugin
Invoke-CheckedProcess 'Repair missing Qt plugin' $setup $accepted
if ((Get-FileHash $plugin).Hash -ne $expected) {throw 'Repair did not restore the plugin'}
Confirm-InstalledApp
Invoke-CheckedProcess 'Repaired startup and TLS' $app '--verify-ogd'
Set-Content "$root/version.txt" '65000.9.9' -Encoding ascii
Invoke-CheckedProcess 'Reject simulated newer version' $setup $accepted $false
if ((Get-Content "$root/version.txt" -Raw).Trim() -ne '65000.9.9') {throw 'Newer marker overwritten'}
Invoke-CheckedProcess 'Uninstall' "$root/unins000.exe" $flags
for ($i=0;$i -lt 100 -and (Test-Path -LiteralPath $app);$i++) {Start-Sleep -Milliseconds 100}
foreach ($file in $app,$link,$desk,$plugin) { if(Test-Path -LiteralPath $file){throw "Uninstall left $file"} }
Write-Host "Verified Windows x64 installer $Version in a clean profile"
