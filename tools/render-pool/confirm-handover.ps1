# Post-cutover authorisation only. This does not stop or start Docker or enable work.
[CmdletBinding(SupportsShouldProcess)]
param([Parameter(Mandatory)][string]$WorkspaceRoot)
$ErrorActionPreference = 'Stop'
$root = (Get-Item -LiteralPath $WorkspaceRoot).FullName.TrimEnd('\')
$suffix = if ([string]::IsNullOrWhiteSpace($env:PEPPER_WORKSPACE_SUFFIX)) { '\The Huddle\Production' } else { $env:PEPPER_WORKSPACE_SUFFIX.Trim().Replace('/','\').TrimEnd('\') }
if (!$suffix.StartsWith('\')) { $suffix = '\' + $suffix.TrimStart('\') }
if (!$root.EndsWith($suffix,[StringComparison]::OrdinalIgnoreCase)) {
    throw 'Expected the approval watcher production workspace.'
}
$pool = Join-Path $root '.pepper\render-pool\v1'
function Assert-WatcherStopped {
    $context = docker context show
    if ($LASTEXITCODE -or $context -notin @('desktop-linux','default') -or $env:DOCKER_HOST) {
        throw 'Run locally on the verified watcher host.'
    }
    $state = docker inspect approval-flow-watcher --format '{{.State.Status}} {{.HostConfig.RestartPolicy.Name}} {{.Config.Image}}'
    if ($LASTEXITCODE -or $state -ne 'exited no approval-flow-approval-watcher') {
        throw 'The original watcher must be stopped with automatic restart disabled.'
    }
    $running = docker ps --format '{{.Names}} {{.Image}}'
    if ($LASTEXITCODE -or ($running -match 'approval-flow|approval-watcher')) {
        throw 'Check for another running approval watcher.'
    }
}
Assert-WatcherStopped
$locks = Get-ChildItem -LiteralPath $root -Recurse -File -Filter 'approval-watcher.lock' -Force
if ($locks) { throw 'Outstanding export locks require reconciliation.' }
$gate = [IO.File]::Open("$pool\control.lock",'Open','Read','None')
try {
    $record = (Get-Content -LiteralPath "$pool\control.json" -Raw | ConvertFrom-Json).data
    if ($record.schema -cne 'pepper.approvals/1' -or $record.mode -cne 'disabled' -or
        $record.workspace -cnotmatch '^[0-9a-f]{32}$' -or $record.ticket -cnotmatch '^[0-9a-f]{32}$' -or
        $record.workspace -cne [IO.File]::ReadAllText("$pool\workspace")) { throw 'Invalid or enabled pool.' }
    $path = "$pool\handover\$($record.ticket).txt"
    if ($PSCmdlet.ShouldProcess($path,'Confirm legacy watcher handover for 15 minutes')) {
        Assert-WatcherStopped
        if (Test-Path -LiteralPath $path) {
            [IO.File]::Move($path,"$path.$([guid]::NewGuid()).expired")
        }
        $body = "$($record.schema) $($record.workspace) $($record.ticket) approval-flow-watcher stopped"
        $bytes = [Text.Encoding]::ASCII.GetBytes($body)
        $file = [IO.File]::Open($path,'CreateNew','Write','None')
        try { $file.Write($bytes,0,$bytes.Length); $file.Flush($true) }
        finally { $file.Dispose() }
    }
} finally { $gate.Dispose() }
