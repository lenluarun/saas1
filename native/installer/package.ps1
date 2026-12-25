param([Parameter(Mandatory)][string]$Build,[Parameter(Mandatory)][string]$Ogd,[Parameter(Mandatory)][string]$Output,[string]$Certificate)
$ErrorActionPreference = "Stop"
$project = Split-Path $PSScriptRoot
$version = [regex]::Match((Get-Content "$Build/CMakeCache.txt" -Raw),'CMAKE_PROJECT_VERSION:STATIC=(\d+\.\d+\.\d+)').Groups[1].Value
if (!$version) {throw 'Build version unavailable'}
$bundle = Join-Path $Output 'bundle'
$runtime = Join-Path $Output 'runtime'
if (Test-Path -LiteralPath $Output) { throw 'Choose a fresh packaging directory' }
if ((Get-Content "$Build/CMakeCache.txt" -Raw) -notmatch 'BM_INTEGRATION_TEST:BOOL=OFF') { throw 'Release builds only' }
New-Item -ItemType Directory -Path $runtime,$bundle | Out-Null
Copy-Item -LiteralPath "$Build/LenluBM.exe" -Destination $runtime
windeployqt.exe --release --no-translations --no-opengl-sw --no-system-d3d-compiler --no-compiler-runtime "$runtime/LenluBM.exe"
if ($LASTEXITCODE) {throw 'Qt deployment failed'}
foreach ($dll in 'libgcc_s_seh-1.dll','libstdc++-6.dll','libwinpthread-1.dll'){
    Copy-Item -LiteralPath (Join-Path (Split-Path (Get-Command g++.exe).Source) $dll) -Destination $runtime
}
Copy-Item "$project/../public/DM-Sans-LICENSE.txt","$project/terms.txt","$project/Notices/*" -Destination $runtime
node "$PSScriptRoot/render.mjs" helper $runtime
if ($LASTEXITCODE) {throw 'Updater generation failed'}
Set-Content "$runtime/version.txt" $version -Encoding ASCII
if ($Certificate) {
    $signer = Get-Item -LiteralPath "Cert:\CurrentUser\My\$Certificate"
    function Set-BmSignature([string]$path) {
        $proof = Set-AuthenticodeSignature -FilePath $path -Certificate $signer -HashAlgorithm SHA256
        if ($proof.Status -ne 'Valid') { throw 'Signature failed' }
    }
    Set-BmSignature "$runtime/LenluBM.exe"
    Set-BmSignature "$runtime/Update.ps1"
    New-FileCatalog -Path $runtime -CatalogFilePath "$Output/release.cat" -CatalogVersion 2.0 | Out-Null
    Set-BmSignature "$Output/release.cat"
    Copy-Item "$Output/release.cat" -Destination $runtime
}
Compress-Archive -Path "$runtime/*" -DestinationPath "$bundle/runtime.zip"
Copy-Item "$PSScriptRoot/Install.cmd" -Destination $bundle
node "$PSScriptRoot/render.mjs" installer $bundle $Ogd $version $Certificate
if ($LASTEXITCODE) {throw 'Installer generation failed'}
if ($Certificate) {
    Set-BmSignature "$bundle/Install.ps1"
    Compress-Archive -Path "$bundle/*" -DestinationPath "$Output/Lenlu-BM-Windows-x64.zip"
} else {
    # A downloaded, unsigned Install.ps1 is blocked on RemoteSigned machines.
    # Keep the legacy archive URL, with just one runnable entry point.
    & "$PSScriptRoot/preview.ps1" -Runtime $runtime -Output $Output
    Compress-Archive -LiteralPath "$Output/Lenlu-BM-Windows-x64-Setup.exe" -CompressionLevel NoCompression -DestinationPath "$Output/Lenlu-BM-Windows-x64.zip"
}
