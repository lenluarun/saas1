param(
    [Parameter(Mandatory)][string]$Runtime,
    [Parameter(Mandatory)][string]$Output,
    [string]$TestRoot
)
$ErrorActionPreference = 'Stop'
$Runtime = (Resolve-Path -LiteralPath $Runtime).Path
$Output = (New-Item -ItemType Directory -Path $Output -Force).FullName
$version = (Get-Content -LiteralPath "$Runtime/version.txt" -Raw).Trim()
if ($version -notmatch '^[1-9]\d*\.\d\.\d$') { throw 'Invalid preview version' }
if ((Test-Path -LiteralPath "$Runtime/release.cat") -or
    (Get-AuthenticodeSignature -LiteralPath "$Runtime/LenluBM.exe").Status -ne 'NotSigned') {
    throw 'Use the publisher-verified installer for signed releases.'
}
$terms = (Get-FileHash -LiteralPath "$Runtime/terms.txt" -Algorithm SHA256).Hash
if ($terms -ne (Get-FileHash -LiteralPath "$PSScriptRoot/../terms.txt" -Algorithm SHA256).Hash) {
    throw 'Workspace and installer terms must match.'
}
$compiler = if ($env:BM_ISCC) { $env:BM_ISCC } else { "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe" }
if (!(Test-Path -LiteralPath $compiler)) { $compiler = (Get-Command ISCC.exe).Source }

# An ICO directory can reference the existing PNG resource without re-encoding it.
$png = [IO.File]::ReadAllBytes("$PSScriptRoot/../../public/icon-192.png")
$icon = Join-Path $Output 'LenluBM.ico'
$header = [byte[]](0,0,1,0,1,0,192,192,0,0,1,0,32,0)
[IO.File]::WriteAllBytes($icon, $header + [BitConverter]::GetBytes($png.Length) + [BitConverter]::GetBytes(22) + $png)
$options = @('/Q', "/O$Output", "/DRuntime=$Runtime", "/DVersion=$version", "/DIcon=$icon", "/DLicenseHash=$terms")
if ($TestRoot) {
    $options += @("/DTestRoot=$TestRoot", '/FLifecycleTest')
}
& $compiler @options "$PSScriptRoot/preview.iss"
if ($LASTEXITCODE) { throw "Inno Setup compilation failed ($LASTEXITCODE)" }
