# Run on the Windows build host. Without a certificate, the inspection
# filename is deliberately ineligible for the OGD release catalogue.
param([string]$Build='build',[string]$Output='out',[string]$Certificate,
      [string]$SaveRuntime,[switch]$FromRuntime)
$ErrorActionPreference = 'Stop'
$version = (Get-Content -LiteralPath "$Build/ogd-version.txt" -Raw).Trim()
if ($version -notmatch '^[1-9]\d{0,7}\.\d\.\d$' -or [version]$version -lt [version]'1.0.5') { throw 'Invalid desktop version' }
$edition = (Get-Content -LiteralPath "$Build/bm-edition.txt" -Raw).Trim()
if ($edition -cnotin @('local','cloud')) {throw 'Unknown edition'}
$title = $edition.Substring(0,1).ToUpperInvariant() + $edition.Substring(1)
$Build = (Resolve-Path -LiteralPath $Build).Path
$Output = (New-Item -ItemType Directory -Force $Output).FullName
$stage = Join-Path $Build ('package-' + [guid]::NewGuid().ToString('N'))
try {
    $runtime = Join-Path $stage 'runtime'
    if ($FromRuntime) {
        # Only accept staged files from the same workflow run. Don't run the
        # application while the publisher key is present on the signing host.
        if (!$Certificate -or $SaveRuntime) { throw 'Signing requires a certificate and a staged runtime' }
        if ($Certificate -notmatch '^[0-9a-f]{40}$') { throw 'Expected the publisher certificate thumbprint' }
        $tree = git -C "$PSScriptRoot/../.." rev-parse 'HEAD^{tree}'
        if ($LASTEXITCODE -or !$tree -or (Get-Content -LiteralPath "$Build/tree.txt" -Raw).Trim() -ne $tree) {
            throw 'Check out the tested source before packaging'
        }
        git -C "$PSScriptRoot/../.." diff --quiet HEAD -- native public/icon-192.png
        if ($LASTEXITCODE) { throw 'Unexpected changes to packaging inputs' }
        New-Item -ItemType Directory -Path $stage | Out-Null
        Copy-Item -LiteralPath "$Build/runtime" -Destination $runtime -Recurse
        if ((Get-AuthenticodeSignature -LiteralPath "$runtime/LenluBM.exe").Status -ne 'NotSigned') {
            throw 'Expected the unsigned application from the inspected build'
        }
        if ((Get-Content -LiteralPath "$runtime/version.txt" -Raw).Trim() -ne $version) { throw 'Staged version mismatch' }
    } else {
        & "$PSScriptRoot/package.ps1" -Build $Build -Ogd bundled -Output $stage -InspectOnly
        $check = Start-Process -WindowStyle Hidden -FilePath "$runtime/LenluBM.exe" -ArgumentList '--verify-ogd' -PassThru -Wait
        if ($check.ExitCode -ne 0) { throw 'The staged executable does not support desktop licensing' }
        $identity = Start-Process -WindowStyle Hidden -FilePath "$runtime/LenluBM.exe" -ArgumentList "--verify-edition $edition" -PassThru -Wait
        if ($identity.ExitCode -ne 0) { throw 'Wrong native edition' }
    }
    if ($SaveRuntime) {
        if ($Certificate -or (Test-Path -LiteralPath $SaveRuntime)) { throw 'Expected a fresh staging folder' }
        New-Item -ItemType Directory -Path $SaveRuntime | Out-Null
        Copy-Item -LiteralPath "$Build/ogd-version.txt","$Build/bm-edition.txt" -Destination $SaveRuntime
        Copy-Item -LiteralPath $runtime -Destination $SaveRuntime -Recurse
    }
    $name = "Lenlu-BM-$edition-$version-Windows-x64-Setup"
    if ($Certificate) {
        node "$PSScriptRoot/../check-windows-login.mjs"
        if ($LASTEXITCODE) { throw 'Website sign-in readiness failed' }
        node "$PSScriptRoot/../release-ready.mjs"
        if ($LASTEXITCODE) { throw 'Private workspace readiness failed' }
        . "$PSScriptRoot/windows-signature.ps1"
        Set-BmSignature -File "$runtime/LenluBM.exe" -Publisher $Certificate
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
    & $compiler /Q "/O$stage" "/DRuntime=$runtime" "/DVersion=$version" "/DIcon=$icon" "/DLicenseHash=$hash" "/DOutputName=$name" /DOgdDesktop=1 "/DEdition=$title" "$PSScriptRoot/preview.iss"
    if ($LASTEXITCODE) { throw 'Inno Setup compilation failed' }
    if ($Certificate) {
        Set-BmSignature -File "$stage/$name.exe" -Publisher $Certificate
        # The clean runner checks the installed bytes against this exact signed EXE.
        if ($FromRuntime) {
            (Get-FileHash -LiteralPath "$runtime/LenluBM.exe").Hash | Set-Content -LiteralPath "$Build/signed-app.sha256"
        }
    }
    Copy-Item -LiteralPath "$stage/$name.exe" -Destination $Output
} finally {
    Write-Verbose "Inspection staging folder retained under $Build."
}
