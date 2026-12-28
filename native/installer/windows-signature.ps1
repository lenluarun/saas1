# Shared by the packager and the clean-machine installation check.
function Assert-BmSignature {
    param([Parameter(Mandatory)][string]$File,
          [Parameter(Mandatory)][ValidatePattern('^[A-Fa-f0-9]{40}$')][string]$Publisher)
    $proof = Get-AuthenticodeSignature -LiteralPath $File
    if ($proof.Status -ne 'Valid' -or $proof.SignatureType -ne 'Authenticode' -or
        !$proof.TimeStamperCertificate -or $proof.SignerCertificate.Thumbprint -ne $Publisher) {
        throw 'Required timestamped publisher signature is missing or invalid'
    }
}

function Set-BmSignature {
    param([Parameter(Mandatory)][string]$File,
          [Parameter(Mandatory)][ValidatePattern('^[A-Fa-f0-9]{40}$')][string]$Publisher)
    $ErrorActionPreference = 'Stop'
    $signer = Get-Item -LiteralPath "Cert:\CurrentUser\My\$Publisher"
    $tsa = $env:BM_TIMESTAMP_URL -as [uri]
    if (!$signer.HasPrivateKey -or !$tsa.IsAbsoluteUri -or $tsa.Scheme -notin 'http','https' -or
        $tsa.UserInfo -or !$tsa.Host) { throw 'Provide a code signing certificate and timestamp service' }
    $sdk = "${env:ProgramFiles(x86)}\Windows Kits\10\bin"
    $signTool = Get-ChildItem "$sdk\*\x64\signtool.exe" -File |
        Sort-Object { [version]$_.Directory.Parent.Name } -Descending | Select-Object -First 1
    if (!$signTool) { throw 'Install the Windows SDK signing tools' }
    # /sha1 selects the certificate in the Windows store. Both digests use SHA-256.
    & $signTool.FullName sign /sha1 $Publisher /fd SHA256 /tr $tsa.AbsoluteUri /td SHA256 $File
    if ($LASTEXITCODE) { throw 'Windows code signing or timestamping failed' }
    Assert-BmSignature -File $File -Publisher $Publisher
}
