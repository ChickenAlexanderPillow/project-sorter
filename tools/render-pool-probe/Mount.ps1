param(
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{32}$')][string]$Run,
    [Parameter(Mandatory)][ValidateSet('a','b')][string]$Role
)
$ErrorActionPreference = 'Stop'
$Role = $Role.ToLowerInvariant()
$lab = '\\NASPLUS\Vault\.pepper-render-pool-lab-v1'
$path = Join-Path $lab $Run
$marker = Join-Path $lab 'probe-v1.marker'
$sentinel = Join-Path $path 'sentinel.json'
foreach ($item in $lab,$marker,$path,$sentinel) {
    if ((Get-Item -Force -LiteralPath $item).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Reparse point' }
}
if ([IO.File]::ReadAllText($marker) -cne 'pepper-probe/1') { throw 'Wrong lab' }
$record = ([IO.File]::ReadAllText($sentinel) | ConvertFrom-Json).data
if ($record.run -cne $Run -or $record.schema -cne 'pepper-probe/1' -or $record.kind -cne 'sentinel') { throw 'Wrong sentinel' }
$expected = (Get-FileHash -LiteralPath $sentinel).Hash.ToLowerInvariant()
$device = docker volume inspect --format '{{.Options.device}}' n8n-1_nas_production
if ($LASTEXITCODE -ne 0 -or $device -ne '//NASPLUS/Vault') { throw 'Expected Vault volume is unavailable' }
docker image inspect --format '{{.Id}}' alpine:latest
if ($LASTEXITCODE -ne 0) { throw 'Local Alpine image unavailable. No pull attempted.' }
$nonce = [guid]::NewGuid().ToString('N')
$guid = [Microsoft.Win32.Registry]::GetValue('HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Cryptography','MachineGuid',$null)
if (!$guid) { throw 'Missing Windows identity' }
$sha = [Security.Cryptography.SHA256]::Create()
try {
    $machine = [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes("pepper-probe/1$guid"))).Replace('-','').Substring(0,16).ToLowerInvariant()
} finally { $sha.Dispose() }
if ($record.mode -eq 'pair' -and (($record.machine -eq $machine) -ne ($Role -eq 'a'))) { throw 'Incorrect PC for this mount check' }
# Mount only the run directory, twice, using an existing external volume. Never use compose up/down.
$compose = @'
services:
  check:
    image: alpine:latest
    pull_policy: never
    network_mode: none
    read_only: true
    cap_drop: [ALL]
    security_opt: [no-new-privileges:true]
    volumes:
      - type: volume
        source: lab
        target: /production
        volume:
          nocopy: true
          subpath: .pepper-render-pool-lab-v1/RUN_ID
      - type: volume
        source: lab
        target: /mnt/production
        volume:
          nocopy: true
          subpath: .pepper-render-pool-lab-v1/RUN_ID
    entrypoint: ["/bin/sh", "-ec"]
    command:
      - |
        set -C
        cd /production
        echo "DIGEST  sentinel.json" | sha256sum -c -
        cd /mnt/production
        echo "DIGEST  sentinel.json" | sha256sum -c -
        printf %s NONCE > /production/from-a-NONCE.txt
        grep -qx NONCE /mnt/production/from-a-NONCE.txt
        printf %s NONCE > /mnt/production/from-b-NONCE.txt
        grep -qx NONCE /production/from-b-NONCE.txt
        test -f /production/held-NONCE.lock
        if cat /production/held-NONCE.lock >/dev/null 2>&1; then echo HANDLE_READABLE; else echo HANDLE_DENIED; fi
volumes:
  lab:
    external: true
    name: n8n-1_nas_production
'@
$compose = $compose.Replace('RUN_ID',$Run).Replace('DIGEST',$expected).Replace('NONCE',$nonce)
$held = [IO.File]::Open((Join-Path $path "held-$nonce.lock"),'CreateNew','ReadWrite','None')
try {
    $held.WriteByte(1)
    $held.Flush($true)
    $output = $compose | docker compose --project-name "pepper-probe-$nonce" -f - run --rm --no-deps --pull never -T check
    if ($LASTEXITCODE -ne 0) { throw 'Compose sentinel check failed' }
    $output | ForEach-Object { Write-Host $_ }
} finally { $held.Dispose() }
foreach ($letter in 'a','b') {
    if ([IO.File]::ReadAllText((Join-Path $path "from-$letter-$nonce.txt")) -cne $nonce) { throw 'Missing return nonce' }
}
$status = if ($output -contains 'HANDLE_DENIED') { 'read-denied' } else { 'readable-or-unknown' }
$receipt = [ordered]@{run=$Run; role=$Role; machine=$machine; utc=[DateTime]::UtcNow.ToString('o'); sentinelSha256=$expected; nonce=$nonce; bothPaths=$true; windowsExclusiveFromLinux=$status}
$stream = [IO.File]::Open((Join-Path $path "mount-$Role-$nonce.json"),'CreateNew','Write','None')
try {
    $bytes = [Text.Encoding]::UTF8.GetBytes(($receipt | ConvertTo-Json -Compress))
    $stream.Write($bytes,0,$bytes.Length)
    $stream.Flush($true)
} finally { $stream.Dispose() }
$receipt | ConvertTo-Json -Compress
