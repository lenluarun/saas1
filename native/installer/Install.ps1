# Lenlu BM - Lenlu Groups
& {
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'
    if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT -or ![Environment]::Is64BitOperatingSystem) {
        throw 'Use Windows x64 for this installer.'
    }
    $version = '__VERSION__'
    $publisher = '__PUBLISHER__'
    $expected = '__SHA256__'
    $app = 'ls'
    $product = 'Lenlu BM'
    $account = 'Workspace'
    $consoleMode = $null
    $originalEncoding = $null
    $auth = $null
    $download = $null
    $outcome = 'No installation completed.'
    $failed = $false
    $esc = [char]27
    $interactive = !$env:NO_COLOR -and $Host.Name -eq 'ConsoleHost' -and $Host.UI.SupportsVirtualTerminal -and ![Console]::IsInputRedirected
    function Update-Lease {}
__TERMINAL__
__RUNTIME__
    try {
__START__
        $choice = Choose 'Workspace installer' "Lenlu BM $version  /  Windows x64" @(
            'Install workspace | Sign in to activate your plan',
            'Repair or update | Install a verified copy of this release',
            'Roll back | Restore the previous verified version',
            'Uninstall | Keep business data and preferences',
            'Exit | Close the installer')
        if ($choice -notin 1,2,3,4) { throw [OperationCanceledException]::new() }
        $homeDir = Get-BmHome
        $link = Get-BmLink
        $backup = Join-Path $homeDir 'previous.lnk'
        $root = Join-Path $homeDir 'releases'
        $shell = New-Object -ComObject WScript.Shell
        function Get-BmTarget([string]$Path) {
            if (!(Test-Path -LiteralPath $Path)) { throw 'No matching installation found.' }
            $file = $shell.CreateShortcut($Path).TargetPath
            $dir = Split-Path $file
            if ((Split-Path $dir) -ne $root -or (Split-Path $file -Leaf) -ne 'LenluBM.exe' -or
                (Split-Path $dir -Leaf) -notmatch '^\d+\.\d+\.\d+-[a-f0-9]{32}$') { throw 'Unmanaged shortcut.' }
            return $dir
        }
        if ($choice -eq 4) {
            $null = Get-BmTarget $link
            if ((Choose 'Uninstall Lenlu BM?' 'Close the workspace before continuing.' @('Cancel','Remove installed versions')) -ne 2) {
                throw [OperationCanceledException]::new()
            }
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
            $outcome = 'Lenlu BM uninstalled. Workspace preferences were kept.'
            return
        }
        if ($choice -eq 3) {
            $current = Get-BmTarget $link
            $previous = Get-BmTarget $backup
            $previousVersion = (Split-Path $previous -Leaf).Split('-')[0]
            if (!$publisher) { throw 'Rollback requires signed releases. Use a verified installer to restore an unsigned preview.' }
            Test-BmRuntime $previous $previousVersion $publisher
            Set-BmShortcut $previous
            $outcome = "Restored Lenlu BM $previousVersion."
            return
        }
        if (Test-Path -LiteralPath $link) {
            $current = Get-BmTarget $link
            $proof = Get-AuthenticodeSignature -LiteralPath (Join-Path $current 'LenluBM.exe') -ErrorAction SilentlyContinue
            if ($proof.Status -eq 'Valid' -and $proof.SignerCertificate.Thumbprint -ne $publisher) { throw 'Use the signed installer from the current publisher.' }
            if ([version](Split-Path $current -Leaf).Split('-')[0] -gt [version]$version) { throw 'Use Roll back to restore an earlier version.' }
        }
        $consent = Read-Field 'Terms and conditions' 'Read the terms. Use arrows or scroll to page.'
        if ($consent -ne 'Y') { $outcome = 'Lenlu BM terms declined.'; throw [OperationCanceledException]::new() }
        $activation = Choose 'Activate workspace' 'A workspace account is required to use Lenlu BM.' @(
            'Verify now | Check license and subscription',
            'Sign in on first launch | No credentials stored by the installer',
            'Exit | Cancel setup')
        if ($activation -notin 1,2) { throw [OperationCanceledException]::new() }
        if ($activation -eq 1) {
            $api = 'https://bm.lenlu.me/api'
            $session = New-Object Microsoft.PowerShell.Commands.WebRequestSession
            $session.Headers['X-BM-Client'] = 'native'
            $credentials = @{ email = Read-Field 'Email' 'Use your workspace email'; password = Read-Field 'Password' 'Enter your workspace password' }
            try {
                while ($true) {
                    try {
                        $payload = [Text.Encoding]::UTF8.GetBytes(($credentials | ConvertTo-Json -Compress))
                        $null = Invoke-RestMethod -Uri "$api/login" -WebSession $session -Method Post -ContentType 'application/json' -Body $payload -MaximumRedirection 0 -TimeoutSec 25
                        break
                    } catch {
                        if (!$credentials.code -and $_.ErrorDetails.Message -match 'authenticator or recovery code') {
                            $credentials.code = Read-Field 'Authenticator or recovery code' 'Enter the code for your account'
                            continue
                        }
                        throw 'Sign-in failed. Check your credentials and license. Expired owners can request renewal from the workspace login.'
                    }
                }
                $license = Invoke-RestMethod -Uri "$api/native/manifest" -WebSession $session -MaximumRedirection 0 -TimeoutSec 25
                if (!$license.tenant -or !$license.actor -or $license.schema -ne 1) { throw 'No active workspace.' }
            } finally {
                $credentials.Clear()
                $payload = $null
                try { $null = Invoke-RestMethod -Uri "$api/logout" -WebSession $session -Method Post -ContentType 'application/json' -Body '{}' -MaximumRedirection 0 -TimeoutSec 10 } catch {}
                $session = $null
            }
        }
        Show-Panel 'Setup' 'Verifying the workspace package...'
        $archive = if ($PSScriptRoot) { Join-Path $PSScriptRoot 'runtime.zip' }
        if (!$archive -or !(Test-Path -LiteralPath $archive -PathType Leaf)) {
            $download = Join-Path ([IO.Path]::GetTempPath()) ("LenluBM-" + [guid]::NewGuid().ToString('N') + '.zip')
            Invoke-WebRequest -Uri "https://bm.lenlu.me/native/windows/$version.zip" -UseBasicParsing -MaximumRedirection 0 -TimeoutSec 300 -OutFile $download
            $archive = $download
        }
        $exe = Install-BmRuntime $archive $expected $version $publisher
        $acceptance = @{product=$product;version=$version;accepted=[DateTime]::UtcNow.ToString('o');terms='__TERMS_HASH__'}
        $acceptance | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $homeDir 'installer-consent.json') -Encoding UTF8
        $outcome = "Lenlu BM $version installed. SHA-256 verified. Open Lenlu BM from Start and sign in to activate your plan."
    } catch [OperationCanceledException] {
    } catch {
        $outcome = "Installation failed. $($_.Exception.Message)"
        $failed = $true
    } finally {
        if ($null -ne $consoleMode) {
            [Ogd.InstallerScreenV2]::Stop($consoleMode)
            [Console]::Write("$esc[0m$esc[?25h$esc[?1049l")
            if ($originalEncoding) { [Console]::OutputEncoding = $originalEncoding }
        }
        if ($download -and (Test-Path -LiteralPath $download)) { Remove-Item -LiteralPath $download }
        Write-Host "`n  OGD  /  Session summary" -ForegroundColor Cyan
        Write-Host "  $outcome"
    }
    if ($failed) { throw 'Setup was not completed.' }
}
