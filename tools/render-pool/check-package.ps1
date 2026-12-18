param(
    [Parameter(Mandatory)][string]$Installer,
    [string]$SevenZip = '7z.exe'
)
$ErrorActionPreference = 'Stop'
$out = Join-Path $env:TEMP ("PepperInventory-" + [guid]::NewGuid())
& $SevenZip x $Installer "-o$out" -y | Out-Null
if ($LASTEXITCODE) { throw 'NSIS extraction failed' }
$manifest = Get-Content src-tauri/approval-manifest.json -Raw | ConvertFrom-Json
if ($manifest.workspace -cne '' -or @($manifest.files.PSObject.Properties).Count -ne 9) {
    throw 'Expected nine unbound approval resources'
}
# Bundling changes only the Tauri bundle type marker in the installed PE.
node "$PSScriptRoot/check-app.cjs" "src-tauri/target/release/pepper.exe" "$out/pepper.exe"
if ($LASTEXITCODE) { throw 'Installed app differs from the build' }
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
# 7-Zip also exposes NSIS plugins that run during installation.
$allowed = @('pepper.exe') + @($expected.Keys)
foreach ($plugin in 'modern-wizard.bmp','nsDialogs.dll','NSISdl.dll','nsis_tauri_utils.dll','StartMenu.dll','System.dll') {
    $allowed += '$PLUGINSDIR\' + $plugin
}
# TEMP may use a short Windows path while FullName contains the long path.
# Enumerate relative names directly, including hidden files.
$actual = @(Get-ChildItem -LiteralPath $out -Force -Recurse -File -Name)
$diff = Compare-Object $allowed $actual -CaseSensitive
if ($diff) {
    $diff | Format-Table InputObject, SideIndicator | Out-Host
    throw 'Unexpected installer file inventory'
}
node tools/render-pool/check-worker.cjs "$out\resources"
if ($LASTEXITCODE) { throw 'Extracted worker check failed' }
Write-Host "Verified Pepper and $($expected.Count) packaged resources in $out"
