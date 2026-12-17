$ErrorActionPreference = 'Stop'
Set-Location "$PSScriptRoot/../.."
if ($env:PEPPER_SIGNING_SHA256 -notmatch '^[a-f0-9]{64}$') { throw 'Missing signing pin' }
if ((dotnet --version) -ne '8.0.301') { throw 'Require SDK 8.0.301' }
$out = "src-tauri/resources/approvals"
$build = Join-Path $env:TEMP ("PepperPublish-" + [guid]::NewGuid())
dotnet publish "$PSScriptRoot/RenderPool.csproj" --artifacts-path $build -c Release -r win-x64 --self-contained -p:OutputType=WinExe -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -p:DebugType=None -o "$build/out"
if ($LASTEXITCODE) { throw 'Worker publish failed' }
$fresh = "$build/out/RenderPool.exe"
& "$PSScriptRoot/sign.ps1" $fresh
New-Item $out -ItemType Directory -Force | Out-Null
$files = @{}
foreach ($line in Get-Content "$PSScriptRoot/inputs.sha256") {
    $hash,$relative = $line.Split(' ')
    $name = Split-Path $relative -Leaf
    Copy-Item "$PSScriptRoot/$relative" "$out/$name" -Force
    if ((Get-FileHash "$out/$name").Hash -ne $hash) { throw "Unexpected $name" }
    $files[$name] = $hash.ToLowerInvariant()
}
Copy-Item $fresh $out -Force
& "$PSScriptRoot/sign.ps1" "$out/RenderPool.exe" -VerifyOnly
$worker = [IO.File]::ReadAllBytes("$PWD/$out/RenderPool.exe")
if ([BitConverter]::ToUInt16($worker,([BitConverter]::ToInt32($worker,60)+92)) -ne 2) { throw 'Console workers are not permitted' }
$files['RenderPool.exe'] = (Get-FileHash "$out/RenderPool.exe").Hash.ToLowerInvariant()
if (@(Get-ChildItem $out -Force).Count -ne $files.Count) { throw 'Unexpected approval resources' }
$manifest = @{workspace="";files=$files} | ConvertTo-Json
[IO.File]::WriteAllText("$PWD/src-tauri/approval-manifest.json", $manifest)
$manifest
