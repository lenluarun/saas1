param([Parameter(Mandatory)][string]$Build,[Parameter(Mandatory)][string]$Ogd,[Parameter(Mandatory)][string]$Output,[string]$Certificate,[switch]$InspectOnly)
$ErrorActionPreference = "Stop"
$project = Split-Path $PSScriptRoot
$version = [regex]::Match((Get-Content "$Build/CMakeCache.txt" -Raw),'CMAKE_PROJECT_VERSION:STATIC=(\d+\.\d+\.\d+)').Groups[1].Value
if (!$version) {throw 'Build version unavailable'}
$bundle = Join-Path $Output 'bundle'
$runtime = Join-Path $Output 'runtime'
if ($InspectOnly -and ($Certificate -or $env:BM_LOCAL_STAGE -ne '0')) { throw 'Expected an unsigned production inspection build' }
if (Test-Path -LiteralPath $Output) { throw 'Choose a fresh packaging directory' }
if ((Get-Content "$Build/CMakeCache.txt" -Raw) -notmatch 'BM_INTEGRATION_TEST:BOOL=OFF') { throw 'Release builds only' }
New-Item -ItemType Directory -Path $runtime,$bundle | Out-Null
Copy-Item -LiteralPath "$Build/LenluBM.exe" -Destination $runtime
$msvc = (Get-Content "$Build/CMakeCache.txt" -Raw) -match 'CMAKE_CXX_COMPILER:[^=]+=.*[/\\]cl.exe'
windeployqt.exe --release --no-translations --no-opengl-sw --no-system-d3d-compiler --no-compiler-runtime "$runtime/LenluBM.exe"
if ($LASTEXITCODE) {throw 'Qt deployment failed'}
if ($msvc) {
    # Deploy the redistributable CRT locally for users without Visual Studio.
    $crt = Get-ChildItem "$env:VCToolsRedistDir\x64\Microsoft.VC*.CRT" -Directory | Select-Object -First 1
    if (!$crt) { throw 'MSVC redistributable runtime not found' }
    Copy-Item "$($crt.FullName)\*.dll" -Destination $runtime
} else {
    foreach ($dll in 'libgcc_s_seh-1.dll','libstdc++-6.dll','libwinpthread-1.dll'){
        Copy-Item -LiteralPath (Join-Path (Split-Path (Get-Command g++.exe).Source) $dll) -Destination $runtime
    }
}
Copy-Item "$project/../public/DM-Sans-LICENSE.txt","$project/terms.txt","$project/Notices/*" -Destination $runtime
if ($InspectOnly) {
    Set-Content "$runtime/version.txt" $version -Encoding ASCII
    $originalPath = $env:PATH
    try {
        $env:PATH = "$env:WINDIR\System32;$env:WINDIR"
        $test = Start-Process -FilePath "$runtime/LenluBM.exe" -ArgumentList '--verify-install' -WorkingDirectory $runtime -WindowStyle Hidden -PassThru
        if (!$test.WaitForExit(30000)) { $test.Kill(); throw 'Startup check timed out' }
        if ($test.ExitCode -ne 0) { throw 'Startup check failed' }
    } finally { $env:PATH = $originalPath }
    Compress-Archive -Path "$runtime/*" -DestinationPath "$Output/Lenlu-BM-Windows-x64-unsigned.zip"
    return
}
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
    Compress-Archive -LiteralPath "$Output/Lenlu-BM-Windows-x64-CLI.exe" -CompressionLevel NoCompression -DestinationPath "$Output/Lenlu-BM-Windows-x64.zip"
}
