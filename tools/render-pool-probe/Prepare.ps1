$ErrorActionPreference = 'Stop'
$exe = Join-Path $env:LOCALAPPDATA 'PepperProbeBuild\probe.exe'
if (!(Test-Path -LiteralPath $exe)) { throw 'Run Build.ps1 first' }
$run = & $exe prepare
if ($LASTEXITCODE -ne 0 -or $run -cnotmatch '^[0-9a-f]{32}$') { throw 'Could not prepare a fresh run' }
$path = "\\NASPLUS\Vault\.pepper-render-pool-lab-v1\$run"
$mount = Join-Path $PSScriptRoot 'Mount.ps1'
[IO.File]::Copy($mount, (Join-Path $path 'Mount.ps1'),$false)
$binaryHash = (Get-FileHash -LiteralPath $exe).Hash
$mountHash = (Get-FileHash -LiteralPath $mount).Hash
$launcher = @'
@echo off
setlocal
title Pepper NAS test - PC ROLE_ID
echo Pepper Phase 1 - PC ROLE_ID - synthetic test only
echo Leave this window open. No administrator rights are needed.
powershell.exe -NoProfile -Command "$ErrorActionPreference='Stop'; $p='\\NASPLUS\Vault\.pepper-render-pool-lab-v1\RUN_ID'; $d=Join-Path $env:LOCALAPPDATA ('PepperProbe-'+[guid]::NewGuid().ToString('N')); New-Item -ItemType Directory -Path $d | Out-Null; $exe=Join-Path $d 'probe.exe'; $mount=Join-Path $d 'Mount.ps1'; [IO.File]::Copy((Join-Path $p 'probe.exe'),$exe,$false); [IO.File]::Copy((Join-Path $p 'Mount.ps1'),$mount,$false); if ((Get-FileHash -LiteralPath $exe).Hash -ne 'BINARY_HASH' -or (Get-FileHash -LiteralPath $mount).Hash -ne 'MOUNT_HASH') { throw 'Package hash mismatch' }; & $exe role pair RUN_ID ROLE_ID; if ($LASTEXITCODE -ne 0) { exit 2 }; Write-Host 'Windows tests passed. Checking the isolated Docker mount.'; powershell.exe -NoProfile -ExecutionPolicy Bypass -File $mount -Run RUN_ID -Role ROLE_ID; if ($LASTEXITCODE -ne 0) { exit 3 }"
if errorlevel 3 (
  echo Windows tests passed. Docker check pending. Please report the error above.
) else if errorlevel 1 (
  echo Test stopped. Please report the error above. Keep this run for review.
) else (
  echo Test data saved. Please report the result for review.
)
pause
'@
foreach ($role in 'a','b') {
    $cmd = $launcher.Replace('RUN_ID',$run).Replace('ROLE_ID',$role).Replace('BINARY_HASH',$binaryHash).Replace('MOUNT_HASH',$mountHash)
    $cmd = $cmd -replace "\r?\n","`r`n"
    $name = if ($role -eq 'a') { 'Start-A.cmd' } else { 'Join-B.cmd' }
    $stream = [IO.File]::Open((Join-Path $path $name),'CreateNew','Write','None')
    try {
        $bytes = [Text.Encoding]::ASCII.GetBytes($cmd)
        $stream.Write($bytes,0,$bytes.Length)
        $stream.Flush($true)
    } finally { $stream.Dispose() }
}
Write-Output $path
