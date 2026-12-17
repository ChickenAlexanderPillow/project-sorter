# Use only on a new GitHub-hosted Windows runner. Never write the PFX to disk.
$ErrorActionPreference='Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or
    !$env:PEPPER_PFX_PASSWORD -or !$env:PEPPER_PFX_BASE64) { throw 'Hosted runner and publisher credentials required' }
try {
    $flags=[Security.Cryptography.X509Certificates.X509KeyStorageFlags]::PersistKeySet
    $cert=[Security.Cryptography.X509Certificates.X509Certificate2]::new(
        [Convert]::FromBase64String($env:PEPPER_PFX_BASE64),$env:PEPPER_PFX_PASSWORD,$flags)
} catch { throw 'Cannot import encrypted Pepper PFX' }
$hash=[BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($cert.RawData)).Replace('-','')
if ($hash -ne $env:PEPPER_SIGNING_SHA256 -or !$cert.HasPrivateKey -or
    $cert.Subject -ne 'CN=Pepper Internal Publishing') { throw 'Wrong publisher' }
$store=[Security.Cryptography.X509Certificates.X509Store]::new('My','CurrentUser')
$store.Open('ReadWrite')
try { $store.Add($cert) } finally { $store.Close() }
# Headless runner avoids interactive per-user root confirmation.
$file=Join-Path $env:RUNNER_TEMP 'pepper-public.cer'
[IO.File]::WriteAllBytes($file,$cert.RawData)
Import-Certificate -FilePath $file -CertStoreLocation Cert:\LocalMachine\Root | Out-Null
if (!$cert.Verify()) { throw 'Runner publisher trust failed' }
