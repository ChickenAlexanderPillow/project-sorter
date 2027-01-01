param(
    [Parameter(Mandatory)][string]$Installer,
    [string]$SevenZip = '7z.exe'
)
$ErrorActionPreference = 'Stop'
$out = Join-Path $env:TEMP ("PepperInventory-" + [guid]::NewGuid())
& $SevenZip x $Installer "-o$out" -y | Out-Null
if ($LASTEXITCODE) { throw 'NSIS extraction failed' }
$manifest = Get-Content src-tauri/approval-manifest.json -Raw | ConvertFrom-Json
if ($manifest.workspace -cne '' -or @($manifest.files.PSObject.Properties).Count -ne 10 -or !$manifest.files.'thumbnail.mjs') {
    throw 'Expected ten unbound worker resources including thumbnail preparation'
}
# Bundling changes only the Tauri bundle type marker in the installed PE.
node "$PSScriptRoot/check-app.cjs" "src-tauri/target/release/pepper.exe" "$out/pepper.exe"
if ($LASTEXITCODE) { throw 'Installed app differs from the build' }
$expected = @{}
foreach ($item in $manifest.files.PSObject.Properties) {
    $expected["resources\approvals\$($item.Name)"] = $item.Value
}
$mediaTools = @(
    'ffprobe.exe', 'FFmpeg-README.txt', 'README.md', 'LICENSE.txt',
    'copy.mjs', 'editorial.mjs', 'exhibitor.txt', 'library.mjs', 'thumbnail.mjs'
)
foreach ($name in $mediaTools) {
    $expected["resources\media-tools\$name"] = (Get-FileHash "src-tauri/resources/media-tools/$name").Hash
}
$audioRoot = 'src-tauri/resources/audio-runtime/windows-x64'
if (!(Test-Path -LiteralPath "$audioRoot/runtime.json" -PathType Leaf)) {
    throw 'Fetch the pinned Windows audio runtime before checking the installer'
}
Get-ChildItem -LiteralPath 'src-tauri/resources/audio' -File | ForEach-Object {
    $expected["resources\audio\$($_.Name)"] = (Get-FileHash $_.FullName).Hash
}
Get-ChildItem -LiteralPath $audioRoot -Recurse -File | ForEach-Object {
    $relative = $_.FullName.Substring((Resolve-Path $audioRoot).Path.Length).TrimStart('\')
    $expected["resources\audio-runtime\windows-x64\$relative"] = (Get-FileHash $_.FullName).Hash
}
foreach ($path in $expected.Keys) {
    if ((Get-FileHash -LiteralPath "$out\$path").Hash -ne $expected[$path]) {
        throw "Installer mismatch at $path"
    }
}
# Recent 7-Zip versions also extract the NSIS WriteUninstaller payload.
# Only accept it at the root and verify its archive type without executing it.
$allowed = @('pepper.exe') + @($expected.Keys)
if (Test-Path -LiteralPath "$out\uninstall.exe" -PathType Leaf) {
    $info = & $SevenZip l -slt "$out\uninstall.exe"
    if ($LASTEXITCODE -or !($info -cmatch '^SubType = NSIS-3 Unicode \(Uninstall\)$')) {
        throw 'Unexpected NSIS uninstaller'
    }
    $allowed += 'uninstall.exe'
}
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
