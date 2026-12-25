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
$defines = @()
if ($env:BM_LOCAL_STAGE -eq '1') {
    $options += '/DLocalStage=1'
    $defines += '/define:LOCAL_STAGE'
}
if ($TestRoot) {
    $options += @("/DTestRoot=$TestRoot", '/FLifecycleTest')
}
& $compiler @options "$PSScriptRoot/preview.iss"
if ($LASTEXITCODE) { throw "Inno Setup compilation failed ($LASTEXITCODE)" }

$setup = if ($TestRoot) { "$Output/LifecycleTest.exe" } else { "$Output/Lenlu-BM-Windows-x64-Setup.exe" }
$name = if ($TestRoot) { 'TestCli.exe' } else { 'Lenlu-BM-Windows-x64-CLI.exe' }
$cli = Join-Path $Output $name
$screen = Get-Content -LiteralPath "$PSScriptRoot/Terminal.ps1" -Raw
$ascii = [regex]::Match($screen,'(?s)lsplain = @\((.*?)\)').Groups[1].Value
$lines = [regex]::Matches($ascii,'"([^"]+)"') | ForEach-Object { '      '+$_.Groups[1].Value }
if ($lines.Count -ne 8) {throw 'OGD logo missing'}
Set-Content -LiteralPath "$Output/logo.txt" -Value $lines -Encoding ASCII
Set-Content -LiteralPath "$Output/setup.sha256" -Value (Get-FileHash -LiteralPath $setup).Hash -Encoding ASCII
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
& $csc @defines /nologo /target:exe /platform:x64 /optimize+ "/win32icon:$icon" "/out:$cli" `
    "/resource:$setup,Setup" "/resource:$Output/logo.txt,Logo" "/resource:$Runtime/terms.txt,License" `
    "/resource:$Runtime/version.txt,Version" "/resource:$Output/setup.sha256,Checksum" "$PSScriptRoot\WorkspaceCli.cs"
if ($LASTEXITCODE) {throw 'CLI compilation failed'}
& $cli --check
if ($LASTEXITCODE) {throw 'CLI payload verification failed'}
