param([Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{32}$')][string]$Run)
$ErrorActionPreference = 'Stop'
$lab = '\\NASPLUS\Vault\.pepper-render-pool-lab-v1'
$path = Join-Path $lab $Run
$marker = Join-Path $lab 'probe-v1.marker'
$mount = Join-Path $path 'Mount.ps1'
foreach ($item in $lab,$path,$marker,$mount) {
    if ((Get-Item -LiteralPath $item -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected reparse point' }
}
if ([IO.File]::ReadAllText($marker) -cne 'pepper-probe/1') { throw 'Wrong lab' }
$hash = (Get-FileHash -LiteralPath (Join-Path $PSScriptRoot 'Mount.ps1')).Hash
if ($hash -ne (Get-FileHash -LiteralPath $mount).Hash) { throw 'Mount script differs from trusted copy' }
foreach ($role in 'a','b') {
    $verified = ([IO.File]::ReadAllText((Join-Path $path "$role-verified.json")) | ConvertFrom-Json).data
    if ($verified.mode -ne 'pair' -or $verified.run -cne $Run -or $verified.role -ne $role -or $verified.kind -ne 'verified') {
        throw 'Require completed Windows pair first'
    }
}
$cmd = @'
@echo off
setlocal
title Pepper - PC B Docker mount only
echo This checks the existing Docker mount. It will not repeat the Windows tests.
echo If a prerequisite is missing, report the error and leave settings alone.
powershell.exe -NoProfile -Command "$ErrorActionPreference='Stop'; $p='\\NASPLUS\Vault\.pepper-render-pool-lab-v1\RUN_ID'; $d=Join-Path $env:LOCALAPPDATA ('PepperProbe-'+[guid]::NewGuid().ToString('N')); New-Item -ItemType Directory -Path $d | Out-Null; $m=Join-Path $d 'Mount.ps1'; [IO.File]::Copy((Join-Path $p 'Mount.ps1'),$m,$false); if ((Get-FileHash -LiteralPath $m).Hash -ne 'HASH_HERE') {throw 'Package hash mismatch'}; if (!(Get-Command docker.exe -ErrorAction SilentlyContinue)){throw 'Docker CLI unavailable on PC B'}; if ($env:DOCKER_HOST -and $env:DOCKER_HOST -notlike 'npipe:*'){throw 'Non-local Docker host. Stopped.'}; $endpoint=(docker context inspect --format '{{.Endpoints.docker.Host}}'); if ($LASTEXITCODE -ne 0 -or $endpoint -notlike 'npipe:*') {throw 'No local Docker context. Stopped.'}; $os=docker info --format '{{.OSType}}' 2>$null; if ($LASTEXITCODE -ne 0 -or $os -ne 'linux') {throw 'No running local Linux engine. No settings changed.'}; Set-Location -LiteralPath $d; powershell.exe -NoProfile -ExecutionPolicy Bypass -File $m -Run RUN_ID -Role b; exit $LASTEXITCODE"
if errorlevel 1 (
  echo Docker check pending. Keep the error text for review.
) else (
  echo Docker receipt saved for review.
)
pause
'@
$cmd = $cmd.Replace('RUN_ID',$Run).Replace('HASH_HERE',$hash) -replace "\r?\n","`r`n"
$launcher = Join-Path $lab ("Check-B-Docker-"+$Run.Substring(0,6)+".cmd")
$stream = [IO.File]::Open($launcher,'CreateNew','Write','None')
try {
    $bytes = [Text.Encoding]::ASCII.GetBytes($cmd)
    $stream.Write($bytes,0,$bytes.Length)
    $stream.Flush($true)
} finally { $stream.Dispose() }
Write-Output $launcher
