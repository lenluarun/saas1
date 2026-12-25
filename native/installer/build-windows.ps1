# Only the Windows packaging step receives the optional signing credentials.
$ErrorActionPreference = 'Stop'
$certificate = $null
try {
    if ($env:BM_WINDOWS_PFX -or $env:BM_WINDOWS_PASSWORD) {
        if (!$env:BM_WINDOWS_PFX -or !$env:BM_WINDOWS_PASSWORD) { throw 'Incomplete Windows signing configuration' }
        $path = Join-Path $env:RUNNER_TEMP ([guid]::NewGuid().ToString('N') + '.pfx')
        [IO.File]::WriteAllBytes($path,[Convert]::FromBase64String($env:BM_WINDOWS_PFX))
        $password = ConvertTo-SecureString $env:BM_WINDOWS_PASSWORD -AsPlainText -Force
        $certificate = Import-PfxCertificate -FilePath $path -CertStoreLocation Cert:\CurrentUser\My -Password $password
        if (!$certificate.HasPrivateKey) { throw 'No Windows signing key' }
    }
    $env:BM_WINDOWS_PFX = $null
    $env:BM_WINDOWS_PASSWORD = $null
    & "$PSScriptRoot/package.ps1" -Build "$PWD/build" -Ogd bundled -Output "$PWD/out" -Certificate $certificate.Thumbprint
    & "$PSScriptRoot/check.ps1" -Bundle "$PWD/out/bundle"
    if ($certificate) {
        Copy-Item "$PWD/out/bundle/runtime.zip" "$PWD/out/Lenlu-BM-Windows-runtime.zip"
    } else {
        & "$PSScriptRoot/check-preview.ps1" -Runtime "$PWD/out/runtime"
    }
} finally {
    if ($path -and (Test-Path -LiteralPath $path)) { Remove-Item -LiteralPath $path -Force }
    if ($certificate) { Remove-Item -LiteralPath $certificate.PSPath -DeleteKey }
}
