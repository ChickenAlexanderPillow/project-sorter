# Dev only. Release builds always run package.ps1 and their own checks.
$ErrorActionPreference = 'Stop'
Set-Location "$PSScriptRoot/../.."
$stamp = 'src-tauri/target/pepper-dev-worker.json'
$manifest = 'src-tauri/approval-manifest.json'
$resources = 'src-tauri/resources/approvals'

function Get-WorkerInputs {
    $sdk = dotnet --version
    if ($LASTEXITCODE -or $sdk -ne '8.0.301') { throw 'Require SDK 8.0.301' }
    $node = node --version
    if ($LASTEXITCODE) { throw 'Cannot determine Node version' }
    "sdk=$sdk node=$node"
    # Include the SDK's implicit C# sources, the pinned vendor files, and
    # packaging and test logic. Ignore generated dotnet build directories.
    $paths = @(
        Get-ChildItem -LiteralPath $PSScriptRoot -Recurse -File -Force |
            Where-Object { $_.FullName -notmatch '[\\/](bin|obj)[\\/]' -and
                $_.Extension -in '.cs','.csproj','.props','.targets','.resx','.ps1','.cjs','.sha256' }
        foreach ($line in Get-Content "$PSScriptRoot/inputs.sha256") {
            Get-Item -LiteralPath (Join-Path $PSScriptRoot $line.Split(' ')[1])
        }
        Get-Item -Path 'global.json','Directory.Build.*','Directory.Packages.props','tools/Directory.Build.*','tools/Directory.Packages.props' -ErrorAction SilentlyContinue
    )
    foreach ($file in $paths | Sort-Object FullName -Unique) {
        "$($file.FullName)=$((Get-FileHash -LiteralPath $file.FullName).Hash)"
    }
}

function Get-WorkerOutputs {
    if (Test-Path -LiteralPath $manifest -PathType Leaf) {
        (Get-FileHash -LiteralPath $manifest).Hash
    }
    if (Test-Path -LiteralPath $resources -PathType Container) {
        foreach ($file in Get-ChildItem -LiteralPath $resources -Force | Sort-Object Name) {
            if ($file.PSIsContainer) { throw "Unexpected worker directory: $file" }
            "$($file.Name)=$((Get-FileHash -LiteralPath $file.FullName).Hash)"
        }
    }
}

$source = @(Get-WorkerInputs)
if (Test-Path -LiteralPath $stamp -PathType Leaf) {
    $snapshot = ConvertTo-Json -Compress -InputObject @($source; Get-WorkerOutputs)
    if ((Get-Content -LiteralPath $stamp -Raw).Trim() -ceq $snapshot) {
        Write-Host 'Render Pool unchanged. Reusing verified dev package.'
        return
    }
}

Write-Host 'Building and checking Render Pool for dev...'
& "$PSScriptRoot/package.ps1" | Out-Host
$outputs = @(Get-WorkerOutputs)
node tools/render-pool/check-worker.cjs
if ($LASTEXITCODE) { throw 'Packaged worker check failed' }
$snapshot = ConvertTo-Json -Compress -InputObject ($source + $outputs)
if ($snapshot -cne (ConvertTo-Json -Compress -InputObject @(Get-WorkerInputs; Get-WorkerOutputs))) {
    throw 'Render Pool inputs or package changed during verification. Retry dev.'
}
New-Item -ItemType Directory -Path 'src-tauri/target' -Force | Out-Null
Set-Content -LiteralPath $stamp -Value $snapshot -Encoding UTF8
