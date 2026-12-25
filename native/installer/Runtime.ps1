# Per-user versioned installs. Keep the current version intact until verification succeeds.
function Install-BmRuntime {
    param([string]$Archive,[string]$Digest,[string]$Version,[string]$Publisher)
    if ($Version -notmatch '^\d+\.\d+\.\d+$' -or $Digest -notmatch '^[a-fA-F0-9]{64}$') { throw 'Invalid release information.' }
    if ((Get-FileHash -LiteralPath $Archive -Algorithm SHA256).Hash -ne $Digest) { throw 'Package integrity check failed.' }
    $homeDir = Join-Path $env:LOCALAPPDATA 'Lenlu Groups\Lenlu BM'
    $instance = Join-Path $homeDir ("releases\" + $Version + "-" + [guid]::NewGuid().ToString('N'))
    $null = New-Item -ItemType Directory -Path $instance -Force
    Expand-Archive -LiteralPath $Archive -DestinationPath $instance
    $appPath = Join-Path $instance 'LenluBM.exe'
    if (!(Test-Path -LiteralPath $appPath -PathType Leaf)) { throw 'Missing workspace executable.' }
    if ($Publisher) {
        $catalog = Join-Path $instance 'release.cat'
        $signature = Get-AuthenticodeSignature -LiteralPath $catalog
        if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Thumbprint -ne $Publisher) { throw 'Unexpected update publisher.' }
        if ((Test-FileCatalog -Path $instance -CatalogFilePath $catalog) -ne 'Valid') { throw 'Update file verification failed.' }
    }
    $shell = New-Object -ComObject WScript.Shell
    $link = Join-Path ([Environment]::GetFolderPath('Programs')) 'Lenlu BM.lnk'
    $shortcut = $shell.CreateShortcut($link)
    $shortcut.TargetPath = $appPath
    $shortcut.WorkingDirectory = $instance
    $shortcut.Description = 'Lenlu BM commerce workspace'
    $shortcut.Save()
    return $appPath
}
