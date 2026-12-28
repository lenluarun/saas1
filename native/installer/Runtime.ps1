# Per-user versioned installs. A failed health check leaves the current shortcut intact.
function Get-BmHome { Join-Path $env:LOCALAPPDATA 'Lenlu Groups\Lenlu BM' }
function Get-BmLink { Join-Path ([Environment]::GetFolderPath('Programs')) 'Lenlu BM.lnk' }

function Test-BmRuntime([string]$Instance,[string]$Version,[string]$Publisher) {
    $appPath = Join-Path $Instance 'LenluBM.exe'
    if (!(Test-Path -LiteralPath $appPath -PathType Leaf)) { throw 'Missing workspace executable.' }
    if ($Publisher) {
        $catalog = Join-Path $Instance 'release.cat'
        foreach ($file in $catalog,$appPath) {
            $signature = Get-AuthenticodeSignature -LiteralPath $file
            if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Thumbprint -ne $Publisher) { throw 'Unexpected update publisher.' }
        }
        if ((Test-FileCatalog -Path $Instance -CatalogFilePath $catalog -FilesToSkip 'release.cat') -ne 'Valid') { throw 'Update file verification failed.' }
    }
    if ((Get-Content -LiteralPath (Join-Path $Instance 'version.txt') -Raw).Trim() -ne $Version) { throw 'Unexpected package version.' }
    $check = Start-Process -FilePath $appPath -ArgumentList '--verify-install' -WorkingDirectory $Instance -PassThru
    if (!$check.WaitForExit(30000)) { $check.Kill(); throw 'Workspace check timed out.' }
    if ($check.ExitCode -ne 0) { throw 'Workspace startup check failed.' }
}

function Set-BmShortcut([string]$Instance) {
    $link = Get-BmLink
    $temp = Join-Path (Split-Path $link) ([guid]::NewGuid().ToString('N') + '.lnk')
    try {
        $shell = New-Object -ComObject WScript.Shell
        $shortcut = $shell.CreateShortcut($temp)
        $shortcut.TargetPath = Join-Path $Instance 'LenluBM.exe'
        $shortcut.WorkingDirectory = $Instance
        $shortcut.Description = 'Lenlu BM commerce workspace'
        $shortcut.Save()
        if (Test-Path -LiteralPath $link) {
            $backup = Join-Path (Get-BmHome) 'previous.lnk'
            [IO.File]::Replace($temp,$link,$backup)
        } else { [IO.File]::Move($temp,$link) }
    } finally {
        if (Test-Path -LiteralPath $temp) { Remove-Item -LiteralPath $temp }
    }
}

function Install-BmRuntime {
    param([string]$Archive,[string]$Digest,[string]$Version,[string]$Publisher)
    if ($Version -notmatch '^[1-9]\d*\.\d\.\d$' -or $Digest -notmatch '^[a-fA-F0-9]{64}$') { throw 'Invalid release information.' }
    if ((Get-FileHash -LiteralPath $Archive -Algorithm SHA256).Hash -ne $Digest) { throw 'Package integrity check failed.' }
    $instance = Join-Path (Get-BmHome) ("releases\" + $Version + "-" + [guid]::NewGuid().ToString('N'))
    $null = New-Item -ItemType Directory -Path $instance -Force
    try {
        Expand-Archive -LiteralPath $Archive -DestinationPath $instance
        Test-BmRuntime $instance $Version $Publisher
        Set-BmShortcut $instance
    } catch {
        Remove-Item -LiteralPath $instance -Force -Recurse -ErrorAction SilentlyContinue
        throw
    }
    return Join-Path $instance 'LenluBM.exe'
}

function Remove-BmRuntime {
    $homeDir = Get-BmHome
    $link = Get-BmLink
    $backup = Join-Path $homeDir 'previous.lnk'
    $root = Join-Path $homeDir 'releases'
    foreach ($path in $homeDir,$root) {
        if ((Get-Item -LiteralPath $path).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected installation path.' }
    }
    foreach ($folder in Get-ChildItem -LiteralPath $root -Directory) {
        if ($folder.Name -notmatch '^\d+\.\d+\.\d+-[a-f0-9]{32}$') { continue }
        if ($folder.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected release path.' }
        if (Test-Path -LiteralPath (Join-Path $folder.FullName 'LenluBM.exe')) {
            Remove-Item -LiteralPath $folder.FullName -Recurse -Force
        }
    }
    foreach ($path in $link,$backup) {
        if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path }
    }
}
