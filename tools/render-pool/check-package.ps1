param(
    [Parameter(Mandatory)][string]$Installer,
    [string]$SevenZip = '7z.exe'
)
$ErrorActionPreference = 'Stop'
$out = Join-Path $env:TEMP ("PepperInventory-" + [guid]::NewGuid())
& $SevenZip x $Installer "-o$out" -y | Out-Null
if ($LASTEXITCODE) { throw 'NSIS extraction failed' }
$manifest = Get-Content src-tauri/approval-manifest.json -Raw | ConvertFrom-Json
# Tauri restores the unsigned Cargo output after bundling. Verify the installed PE.
& "$PSScriptRoot/sign.ps1" "$out/pepper.exe" -VerifyOnly
$expected = @{}
foreach ($item in $manifest.files.PSObject.Properties) {
    $expected["resources\approvals\$($item.Name)"] = $item.Value
}
foreach ($name in 'ffprobe.exe','FFmpeg-README.txt','README.md','LICENSE.txt') {
    $expected["resources\media-tools\$name"] = (Get-FileHash "src-tauri/resources/media-tools/$name").Hash
}
foreach ($path in $expected.Keys) {
    if ((Get-FileHash -LiteralPath "$out\$path").Hash -ne $expected[$path]) {
        throw "Installer mismatch at $path"
    }
}
if (@(Get-ChildItem "$out\resources" -Recurse -File).Count -ne $expected.Count) {
    throw 'Unexpected bundled resources'
}
node tools/render-pool/check-worker.cjs "$out\resources"
if ($LASTEXITCODE) { throw 'Extracted worker check failed' }
Write-Host "Verified Pepper and $($expected.Count) packaged resources in $out"
