param([Parameter(Mandatory)][string]$Runtime)
$ErrorActionPreference = 'Stop'
$Runtime = (Resolve-Path -LiteralPath $Runtime).Path
$root = Join-Path ([IO.Path]::GetTempPath()) ("Lenlu BM test " + [guid]::NewGuid().ToString('N'))
$app = Join-Path $root 'program'
$link = Join-Path $root 'Lenlu BM (Preview).lnk'
$exe = Join-Path $app 'LenluBM.exe'
$installer = Join-Path $root 'LifecycleTest.exe'
$terms = (Get-FileHash -LiteralPath "$Runtime/terms.txt").Hash
$flags = '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART'
$originalPath = $env:PATH

function Invoke-PreviewTest([string]$Name, [string]$File, [string]$Options, [bool]$Success) {
    $log = Join-Path $root "$Name.log"
    $proc = Start-Process -FilePath $File -ArgumentList "$flags $Options /LOG=`"$log`"" -WindowStyle Hidden -PassThru
    if (!$proc.WaitForExit(90000)) { $proc.Kill(); throw "Setup timed out during $Name" }
    if (($proc.ExitCode -eq 0) -ne $Success) {
        if (Test-Path -LiteralPath $log) { Get-Content -LiteralPath $log -Tail 25 | Write-Host }
        throw "$Name returned $($proc.ExitCode)"
    }
    Write-Host "$Name passed"
}
try {
    & "$PSScriptRoot/preview.ps1" -Runtime $Runtime -Output $root -TestRoot $root
    $env:PATH = "$env:WINDIR\System32;$env:WINDIR"
    Invoke-PreviewTest 'No acceptance' $installer '' $false
    if (Test-Path -LiteralPath $app) { throw 'Setup ignored the license prompt.' }
    $flag = Join-Path $root 'simulate-failure'
    New-Item -ItemType File -Path $flag | Out-Null
    Invoke-PreviewTest 'Failed startup' $installer "/AcceptLicense=$terms" $false
    if ((Test-Path -LiteralPath $link) -or (Test-Path -LiteralPath $exe)) {
        throw 'Failed setup left an active installation.'
    }
    Remove-Item -LiteralPath $flag
    '1','n' | & "$root/TestCli.exe" | Out-Null
    if ($LASTEXITCODE -ne 2 -or (Test-Path -LiteralPath $app)) {throw 'CLI did not honor decline'}
    '1','y' | & "$root/TestCli.exe" | Out-Null
    if ($LASTEXITCODE -or !(Test-Path -LiteralPath $exe)) {throw 'CLI install failed'}
    Write-Host 'OGD CLI decline and installation passed'
    # Simulate an earlier version marker in this private installation only.
    Set-Content -LiteralPath "$app/version.txt" -Value '1.0.4' -Encoding ASCII
    $shell = New-Object -ComObject WScript.Shell
    foreach ($step in 'Upgrade','Repair') {
        Invoke-PreviewTest $step $installer "/AcceptLicense=$terms" $true
        if (!(Select-String -LiteralPath "$root/$step.log" -SimpleMatch 'Lenlu BM passed the startup check.')) {
            throw 'Setup did not test the installed runtime.'
        }
        if ($shell.CreateShortcut($link).TargetPath -ne $exe) { throw 'Incorrect shortcut' }
        if (Get-ChildItem -LiteralPath $app -Filter '*.ps1' -Recurse) { throw 'Unexpected preview script' }
        foreach ($file in Get-ChildItem -LiteralPath $Runtime -File -Recurse -Exclude '*.ps1') {
            $dest = Join-Path $app $file.FullName.Substring($Runtime.Length + 1)
            if ((Get-FileHash -LiteralPath $dest).Hash -ne (Get-FileHash -LiteralPath $file.FullName).Hash) {
                throw "Installed file differs from the build: $dest"
            }
        }
        if ($step -eq 'Upgrade') { Remove-Item -LiteralPath "$app/platforms/qwindows.dll" }
    }
    Remove-Item -LiteralPath "$app/platforms/qwindows.dll"
    '2','y' | & "$root/TestCli.exe" | Out-Null
    if ($LASTEXITCODE -or !(Test-Path -LiteralPath "$app/platforms/qwindows.dll") -or
        (Get-FileHash -LiteralPath "$app/platforms/qwindows.dll").Hash -ne (Get-FileHash -LiteralPath "$Runtime/platforms/qwindows.dll").Hash) {
        throw 'CLI repair failed'
    }
    Write-Host 'OGD CLI repair passed'
    Set-Content -LiteralPath "$app/version.txt" -Value '65000.9.9' -Encoding ASCII
    Invoke-PreviewTest 'Downgrade' $installer "/AcceptLicense=$terms" $false
    if ((Get-Content -LiteralPath "$app/version.txt") -ne '65000.9.9') { throw 'Previous version overwritten' }
    Invoke-PreviewTest 'Uninstall' "$app/unins000.exe" '' $true
    # The uninstaller's temporary child removes the original program after it exits.
    for ($i = 0; $i -lt 100; $i++) {
        if (!(Test-Path -LiteralPath $app) -and
            (Select-String -LiteralPath "$root/Uninstall.log" -SimpleMatch 'Log closed.')) { break }
        Start-Sleep -Milliseconds 100
    }
    if ($i -eq 100) { throw 'Uninstall did not finish' }
    foreach ($path in $link, $exe, "$app/platforms/qwindows.dll") {
        if (Test-Path -LiteralPath $path) { throw "Uninstall left $path" }
    }
} finally {
    $env:PATH = $originalPath
    if (Test-Path -LiteralPath $root) {
        $actual = (Resolve-Path -LiteralPath $root).Path
        if ($actual -eq $root -and (Split-Path $actual -Leaf) -match '^Lenlu BM test [a-f0-9]{32}$' -and
            (Split-Path $actual) -eq [IO.Path]::GetTempPath().TrimEnd('\')) {
            Remove-Item -LiteralPath $actual -Recurse -Force
        }
    }
}
