# Lenlu BM - Lenlu Groups
& {
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'
    if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT -or ![Environment]::Is64BitOperatingSystem) {
        throw 'Use Windows x64 for this installer.'
    }
    $version = '__VERSION__'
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
        $choice = Choose 'Workspace installer' 'Lenlu BM  /  Windows x64' @(
            'Install workspace | Verify the subscription at first sign-in',
            'Exit | Close the installer')
        if ($choice -ne 1) { throw [OperationCanceledException]::new() }
        $consent = Read-Field 'Terms and conditions' 'Read the terms. Use arrows or scroll to page.'
        if ($consent -ne 'Y') { $outcome = 'Lenlu BM terms declined.'; throw [OperationCanceledException]::new() }
        Show-Panel 'Setup' 'Verifying the workspace package...'
        $archive = if ($PSScriptRoot) { Join-Path $PSScriptRoot 'runtime.zip' }
        if (!$archive -or !(Test-Path -LiteralPath $archive -PathType Leaf)) {
            $download = Join-Path ([IO.Path]::GetTempPath()) ("LenluBM-" + [guid]::NewGuid().ToString('N') + '.zip')
            Invoke-WebRequest -Uri "https://bm.lenlu.me/native/windows/$version.zip" -UseBasicParsing -MaximumRedirection 0 -TimeoutSec 300 -OutFile $download
            $archive = $download
        }
        $exe = Install-BmRuntime $archive $expected $version ''
        $acceptance = @{product=$product;version=$version;accepted=[DateTime]::UtcNow.ToString('o');terms='__TERMS_HASH__'}
        $acceptance | ConvertTo-Json | Set-Content -LiteralPath (Join-Path (Split-Path $exe) 'installer-consent.json') -Encoding UTF8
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
