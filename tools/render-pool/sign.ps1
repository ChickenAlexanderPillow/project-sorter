param([Parameter(Mandatory)][string]$Path,[switch]$VerifyOnly)
$ErrorActionPreference='Stop'
$pin=$env:PEPPER_SIGNING_SHA256
if ($pin -notmatch '^[0-9A-Fa-f]{64}$') { throw 'Missing Pepper publisher SHA256' }
function Get-PublisherHash($cert) {
    [BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($cert.RawData)).Replace('-','')
}
$matchesByPin = @(Get-ChildItem Cert:\CurrentUser\My | Where-Object { (Get-PublisherHash $_) -eq $pin })
$c=$matchesByPin[0]
if ($matchesByPin.Count -ne 1 -or !$c.HasPrivateKey -or
    ($c.EnhancedKeyUsageList.ObjectId -join ',') -ne '1.3.6.1.5.5.7.3.3' -or
    !$c.Verify() -or $c.NotAfter -le (Get-Date)) { throw 'Invalid Pepper signing identity' }
$file=(Get-Item -LiteralPath $Path).FullName
# Tauri also sends unsigned third-party PE resources to the signing command.
$vendor=@{
    'ffmpeg.exe'='B90225987BDD042CCA09A1EFB5E34E9848F2D1DBF5FBCD388753A44145522997'
    'ffprobe.exe'='05e8fa639450f8191635192871ae37a3ec3e4638fa12f3b7d49c6522ba16a8ed'
    'node.exe'='0F1098A455C7058DAAACCD660D3A71DFED1CC0FFE8BEA826170A7807D36FCEF2'
}
$name=Split-Path $file -Leaf
if ($vendor.ContainsKey($name)) {
    if ((Get-FileHash -LiteralPath $file).Hash -ne $vendor[$name]) { throw "Changed third-party binary $name" }
    return
}
$s=Get-AuthenticodeSignature -LiteralPath $file
if (!$VerifyOnly -and $s.Status -eq 'NotSigned') {
    $s=Set-AuthenticodeSignature -LiteralPath $file -Certificate $c -HashAlgorithm SHA256 -IncludeChain Signer
    $s=Get-AuthenticodeSignature -LiteralPath $file
}
if ($s.Status -ne 'Valid' -or (Get-PublisherHash $s.SignerCertificate) -ne $pin) {
    throw "Pepper signature verification failed for $file ($($s.Status))"
}
Write-Host "Verified publisher on $file"
