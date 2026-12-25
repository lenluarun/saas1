param([Parameter(Mandatory)][string]$Bundle)
$ErrorActionPreference = 'Stop'
$Bundle = (Resolve-Path -LiteralPath $Bundle).Path
function Test-BmScript([string]$Path) {
    $issues = $null
    $tokens = $null
    $null = [Management.Automation.Language.Parser]::ParseFile($Path,[ref]$tokens,[ref]$issues)
    if ($issues.Count) { throw ($issues | Out-String) }
    if ((Get-Content -LiteralPath $Path -Raw) -cmatch '__[A-Z_]{3,}__') { throw "Unresolved template in $Path" }
}
Test-BmScript "$Bundle/Install.ps1"
$scriptText = Get-Content -LiteralPath "$Bundle/Install.ps1" -Raw
$version = [regex]::Match($scriptText,'\$version = ''(\d+\.\d\.\d)''').Groups[1].Value
$publisher = [regex]::Match($scriptText,'\$publisher = ''([a-fA-F0-9]+)''').Groups[1].Value
$hash = (Get-FileHash -LiteralPath "$Bundle/runtime.zip" -Algorithm SHA256).Hash
if (!$version -or !$scriptText.Contains($hash.ToLowerInvariant())) { throw 'Incorrect installer version or SHA-256' }
$stage = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString('N'))
try {
    Expand-Archive -LiteralPath "$Bundle/runtime.zip" -DestinationPath $stage
    Test-BmScript "$stage/Update.ps1"
    if ((Get-Content "$stage/version.txt" -Raw).Trim() -ne $version) { throw 'Inconsistent versions' }
    if ([Environment]::OSVersion.Platform -eq [PlatformID]::Win32NT) {
        . "$PSScriptRoot/Runtime.ps1"
        # Prevent the build kit from hiding missing deployment libraries.
        $originalPath = $env:PATH
        try {
            $env:PATH = "$env:WINDIR\System32;$env:WINDIR"
            Test-BmRuntime $stage $version $publisher
            # Exercise the actual deployment and shortcut functions in a
            # disposable installation without touching the operator's Start menu.
            $sandbox = Join-Path $stage 'lifecycle'
            function Get-BmHome { return $sandbox }
            function Get-BmLink { Join-Path $sandbox 'Test.lnk' }
            $shell = New-Object -ComObject WScript.Shell
            $archive = Join-Path $Bundle 'runtime.zip'
            $first = Install-BmRuntime $archive $hash $version $publisher
            $first = @($first)[-1]
            $second = Install-BmRuntime $archive $hash $version $publisher
            $second = @($second)[-1]
            if ($first -eq $second -or $shell.CreateShortcut((Get-BmLink)).TargetPath -ne $second) {
                throw 'Failed to activate the repaired runtime'
            }
            $backup = Join-Path $sandbox 'previous.lnk'
            if ($shell.CreateShortcut($backup).TargetPath -ne $first) { throw 'Missing recovery target' }
            $bad = Join-Path $sandbox 'interrupted.zip'
            [IO.File]::WriteAllBytes($bad,[byte[]](80,75))
            try {
                $null = Install-BmRuntime $bad $hash $version $publisher
                throw 'Incomplete package accepted'
            } catch {
                if ($_.Exception.Message -ne 'Package integrity check failed.') { throw }
            }
            if ($shell.CreateShortcut((Get-BmLink)).TargetPath -ne $second) { throw 'Damaged current install' }
            Test-BmRuntime (Split-Path $first) $version $publisher
            Set-BmShortcut (Split-Path $first)
            if ($shell.CreateShortcut((Get-BmLink)).TargetPath -ne $first) { throw 'Recovery failed' }
            Remove-BmRuntime
            foreach ($item in $first,$second,$backup,(Get-BmLink)) {
                if (Test-Path -LiteralPath $item) { throw 'Uninstall left managed files' }
            }
        } finally { $env:PATH = $originalPath }
    }
} finally {
    if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
}
Write-Host "Verified Lenlu BM $version package and installer scripts"
