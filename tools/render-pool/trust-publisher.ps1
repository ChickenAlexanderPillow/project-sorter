param([Parameter(Mandatory)][string]$Certificate,
      [Parameter(Mandatory)][ValidatePattern('^[0-9a-fA-F]{64}$')][string]$Sha256,
      [switch]$Remove)
$ErrorActionPreference='Stop'
$file=(Get-Item -LiteralPath $Certificate).FullName
if ((Get-FileHash -LiteralPath $file).Hash -ne $Sha256) { throw 'Certificate fingerprint mismatch' }
$c=[Security.Cryptography.X509Certificates.X509Certificate2]::new($file)
$hash=[Security.Cryptography.SHA256]::Create().ComputeHash($c.RawData)
if ([BitConverter]::ToString($hash).Replace('-','') -ne $Sha256 -or $c.HasPrivateKey) { throw 'Expected one public DER certificate' }
$eku=@($c.Extensions | Where-Object { $_.Oid.Value -eq '2.5.29.37' })
$bc=@($c.Extensions | Where-Object { $_.Oid.Value -eq '2.5.29.19' })
if ($eku.Count -ne 1 -or ($eku[0].EnhancedKeyUsages.Value -join ',') -ne '1.3.6.1.5.5.7.3.3' -or
    $bc.Count -ne 1 -or $bc[0].CertificateAuthority -or $c.Subject -ne $c.Issuer) { throw 'Expected self-signed code signing leaf' }
foreach ($store in 'Root','TrustedPublisher') {
    $location="Cert:\CurrentUser\$store"
    $path="$location\$($c.Thumbprint)"
    if ($Remove) {
        if (Test-Path $path) { Remove-Item -LiteralPath $path -ErrorAction Stop }
    } elseif (!(Test-Path $path)) {
        Import-Certificate -FilePath $file -CertStoreLocation $location | Out-Null
    }
    if ((Test-Path $path) -eq [bool]$Remove) { throw "Check $location" }
}
if (!$Remove -and !$c.Verify()) { throw 'Chain failed. Remove this certificate.' }
