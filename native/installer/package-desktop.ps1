# Run on the Windows build host. Without a certificate, the inspection
# filename is deliberately ineligible for the OGD release catalogue.
param([string]$Build='build',[string]$Output='out',[string]$Certificate)
$ErrorActionPreference = 'Stop'
$version = (Get-Content -LiteralPath "$Build/ogd-version.txt" -Raw).Trim()
if ($version -notmatch '^[1-9]\d{0,7}\.\d\.\d$' -or [version]$version -lt [version]'1.0.5') { throw 'Invalid desktop version' }
$Build = (Resolve-Path -LiteralPath $Build).Path
$Output = (New-Item -ItemType Directory -Force $Output).FullName
$stage = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString('N'))
try {
    & "$PSScriptRoot/package.ps1" -Build $Build -Ogd bundled -Output $stage -InspectOnly
    $runtime = Join-Path $stage 'runtime'
    $check = Start-Process -FilePath "$runtime/LenluBM.exe" -ArgumentList '--verify-ogd' -PassThru -Wait
    if ($check.ExitCode -ne 0) { throw 'The staged executable does not support desktop licensing' }
    $web = Start-Process -FilePath "$runtime/LenluBM.exe" -ArgumentList '--verify-web' -PassThru -Wait
    if ($web.ExitCode -ne 0) { throw 'Windows desktop requires the MSVC website build and WebView2 Runtime' }
    $name = "Lenlu-BM-$version-Windows-x64-Setup"
    if ($Certificate) {
        $signer = Get-Item -LiteralPath "Cert:\CurrentUser\My\$Certificate"
        if (!$signer.HasPrivateKey -or !$env:BM_TIMESTAMP_URL) { throw 'Provide a code signing certificate and timestamp service' }
        function Sign-DesktopFile([string]$file) {
            $proof = Set-AuthenticodeSignature -FilePath $file -Certificate $signer -HashAlgorithm SHA256 -TimestampServer $env:BM_TIMESTAMP_URL
            if ($proof.Status -ne 'Valid' -or !$proof.TimeStamperCertificate) { throw 'Missing valid timestamped signature' }
        }
        Sign-DesktopFile "$runtime/LenluBM.exe"
    } else { $name = "Inspection-$name" }
    $png = [IO.File]::ReadAllBytes("$PSScriptRoot/../../public/icon-192.png")
    $icon = Join-Path $stage 'LenluBM.ico'
    $header = [byte[]](0,0,1,0,1,0,192,192,0,0,1,0,32,0)
    [IO.File]::WriteAllBytes($icon, $header + [BitConverter]::GetBytes($png.Length) + [BitConverter]::GetBytes(22) + $png)
    $terms = [IO.File]::ReadAllText("$runtime/terms.txt").Replace("`r`n","`n")
    [IO.File]::WriteAllText("$runtime/terms.txt", $terms, [Text.UTF8Encoding]::new($false))
    $hash = (Get-FileHash -LiteralPath "$runtime/terms.txt" -Algorithm SHA256).Hash
    $compiler = if ($env:BM_ISCC) { $env:BM_ISCC } else { "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe" }
    if (!(Test-Path -LiteralPath $compiler)) { $compiler = (Get-Command ISCC.exe).Source }
    & $compiler /Q "/O$stage" "/DRuntime=$runtime" "/DVersion=$version" "/DIcon=$icon" "/DLicenseHash=$hash" "/DOutputName=$name" /DOgdDesktop=1 "$PSScriptRoot/preview.iss"
    if ($LASTEXITCODE) { throw 'Inno Setup compilation failed' }
    if ($Certificate) { Sign-DesktopFile "$stage/$name.exe" }
    Move-Item -LiteralPath "$stage/$name.exe" -Destination $Output
} finally {
    if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
}
