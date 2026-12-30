# No keys, imports or certificate creation. Test real files from this build.
param([Parameter(Mandatory)][string]$Version)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/windows-signature.ps1"
$edition=$env:BM_EDITION
if ($edition -cnotin @("local","cloud")) { throw "Choose a native edition" }
$inspection = "out/Inspection-Lenlu-BM-$edition-$Version-Windows-x64-Setup.exe"
$exe = 'staged/runtime/LenluBM.exe'
if ((Get-FileHash -LiteralPath $exe).Hash -ne (Get-FileHash -LiteralPath 'build/LenluBM.exe').Hash) {
    throw 'The runtime staged for signing differs from the inspected application'
}
foreach ($file in $exe, $inspection) {
    if ((Get-AuthenticodeSignature -LiteralPath $file).Status -ne 'NotSigned') {
        throw 'The negative test requires an unsigned candidate'
    }
    try {
        Assert-BmSignature -File $file -Publisher ('0' * 40)
        throw 'The unsigned file passed verification'
    } catch {
        if ($_.Exception.Message -ne 'Required timestamped publisher signature is missing or invalid') { throw }
    }
}
try {
    & "$PSScriptRoot/package-desktop.ps1" -Build staged -FromRuntime -Output rejected
    throw 'Staged package accepted without a certificate'
} catch {
    if ($_.Exception.Message -ne 'Signing requires a certificate and a staged runtime') { throw }
}
if (Get-ChildItem -LiteralPath rejected -File) { throw 'Failed signing left an installer' }
Write-Host 'Verified staged executable and rejected unsigned application, unsigned setup and missing signing certificate'
