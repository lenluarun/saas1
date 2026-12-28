# Compatibility entry for earlier versioned installations. The current
# desktop app performs its own authenticated OGD update check.
param([Parameter(Mandatory)][version]$Current,[Parameter(Mandatory)][int]$WaitFor)
$ErrorActionPreference = 'Stop'
$exe = Join-Path $PSScriptRoot 'LenluBM.exe'
$running = Get-Process -Id $WaitFor -ErrorAction SilentlyContinue
if (!$running -or $running.Path -ne $exe) { return }
if ((Get-AuthenticodeSignature -LiteralPath $exe).Status -ne 'Valid') { return }
$running.WaitForExit()
Start-Process -FilePath $exe -ArgumentList '--check-updates'
