param([Parameter(Mandatory)][version]$Current,[Parameter(Mandatory)][int]$WaitFor)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
__RUNTIME__
# Require the same verified signing certificate on the installed app and
# the complete incoming file catalog. Unsigned test builds never self-upgrade.
$exe = Join-Path $PSScriptRoot 'LenluBM.exe'
$proof = Get-AuthenticodeSignature -LiteralPath $exe
if ($proof.Status -ne 'Valid') { return }
$origin = 'https://bm.lenlu.me/native'
$release = (Invoke-RestMethod -Uri "$origin/releases.json" -MaximumRedirection 0 -TimeoutSec 25).windows
if (!$release -or $release.version -notmatch '^\d+\.\d+\.\d+$' -or [version]$release.version -le $Current) { return }
$zip = Join-Path ([IO.Path]::GetTempPath()) ("LenluBM-" + [guid]::NewGuid().ToString('N') + '.zip')
try {
    Invoke-WebRequest -Uri "$origin/windows/$($release.version).zip" -UseBasicParsing -MaximumRedirection 0 -TimeoutSec 300 -OutFile $zip
    $running = Get-Process -Id $WaitFor -ErrorAction SilentlyContinue
    if ($running -and $running.Path -eq $exe) { $running.WaitForExit() }
    $shell = New-Object -ComObject WScript.Shell
    $link = Join-Path ([Environment]::GetFolderPath('Programs')) 'Lenlu BM.lnk'
    if (!(Test-Path -LiteralPath $link) -or $shell.CreateShortcut($link).TargetPath -ne $exe) { return }
    $null = Install-BmRuntime $zip $release.sha256 $release.version $proof.SignerCertificate.Thumbprint
} finally {
    if (Test-Path -LiteralPath $zip) { Remove-Item -LiteralPath $zip }
}
