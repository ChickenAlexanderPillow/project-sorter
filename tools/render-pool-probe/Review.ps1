param([Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{32}$')][string]$Run)
$ErrorActionPreference = 'Stop'
$exe = Join-Path $env:LOCALAPPDATA 'PepperProbeBuild\probe.exe'
$path = "\\NASPLUS\Vault\.pepper-render-pool-lab-v1\$Run"
$sentinel = Join-Path $path 'sentinel.json'
$expected = (Get-FileHash -LiteralPath $sentinel).Hash.ToLowerInvariant()
$header = ([IO.File]::ReadAllText($sentinel) | ConvertFrom-Json).data
if ($header.mode -ne 'pair' -or $header.run -cne $Run) { throw 'A physical pair run is required' }
if ($header.build -ne (Get-FileHash -LiteralPath $exe).Hash) { throw 'Use the original local build for this run' }
foreach ($role in 'a','b') {
    if (Test-Path -LiteralPath (Join-Path $path "$role-failed.json")) { throw "Failed role $role. Keep evidence and use a new run." }
    if (!(Test-Path -LiteralPath (Join-Path $path "$role-verified.json"))) { throw "Still missing Windows results for $role" }
}
$audit = & $exe audit pair $Run
if ($LASTEXITCODE -ne 0) { throw 'Windows audit failed' }
$result = $audit[-1] | ConvertFrom-Json
if ($result.machineA -ne $header.machine -or $result.machineA -eq $result.machineB -or
    $result.claims -lt 100 -or !$result.bTests.uncertainCommitReconciled) { throw 'Incomplete physical evidence' }
foreach ($role in 'a','b') {
    $ready = ([IO.File]::ReadAllText((Join-Path $path "$role-ready.json")) | ConvertFrom-Json).data
    $receipts = @(Get-ChildItem -LiteralPath $path -File -Filter "mount-$role-*.json")
    if (!$receipts.Count) { throw "Missing Docker receipt for $role" }
    foreach ($file in $receipts) {
        $m = [IO.File]::ReadAllText($file.FullName) | ConvertFrom-Json
        if ($m.run -cne $Run -or $m.role -cne $role -or $m.machine -cne $ready.machine -or
            $m.sentinelSha256 -cne $expected -or $m.bothPaths -ne $true -or
            $m.windowsExclusiveFromLinux -cne 'read-denied' -or $m.nonce -cnotmatch '^[0-9a-f]{32}$') {
            throw "Check mount evidence for $role"
        }
        foreach ($letter in 'a','b') {
            if ([IO.File]::ReadAllText((Join-Path $path "from-$letter-$($m.nonce).txt")) -cne $m.nonce) {
                throw "Missing return nonce for $role"
            }
        }
    }
    Write-Output "PC $role machine $($ready.machine) account $($ready.accountHash) Docker receipts $($receipts.Count)"
}
Write-Output $audit[-1]
Write-Output 'Evidence checks passed. Confirm physical PCs, intended accounts and failure scenarios before sign-off.'
