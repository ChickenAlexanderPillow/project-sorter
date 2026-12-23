$ErrorActionPreference = 'Stop'
Set-Location "$PSScriptRoot/../.."
if ($args[0] -ne 'dev' -or $args -contains '--help' -or $args -contains '-h') {
    & node_modules/.bin/tauri.cmd @args
    exit $LASTEXITCODE
}
$devArgs = @($args | Select-Object -Skip 1)
if (Get-Process -Name pepper,RenderPool -ErrorAction SilentlyContinue) {
    throw 'Close Pepper and let its worker finish before starting dev with the live pool.'
}
$identity = Join-Path $env:LOCALAPPDATA 'com.project.sorter/approval-worker-id'
if (!(Test-Path -LiteralPath $identity) -or (Get-Content -LiteralPath $identity -Raw) -cnotmatch '^[a-f0-9]{32}$') {
    throw 'This computer needs an existing production Pepper worker ID.'
}
Write-Host 'Using the production worker and live workspace on this PC. Close dev before reopening installed Pepper.'
& "$PSScriptRoot/package.ps1"
node tools/render-pool/check-worker.cjs
if ($LASTEXITCODE) { throw 'Packaged worker check failed' }
# Keep Vite hot reload, but avoid killing a live render on Rust file changes.
& node_modules/.bin/tauri.cmd dev --no-watch --config src-tauri/tauri.approvals.conf.json --features approval-resources @devArgs
exit $LASTEXITCODE
