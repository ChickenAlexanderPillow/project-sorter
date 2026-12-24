$ErrorActionPreference = 'Stop'
Set-Location "$PSScriptRoot/../.."
if ((dotnet --version) -ne '8.0.301') { throw 'Require SDK 8.0.301' }
$out = "src-tauri/resources/approvals"
$build = Join-Path $env:TEMP ("PepperPublish-" + [guid]::NewGuid())
# VS Code's C# Dev Kit can enable project data tasks that require a newer SDK.
dotnet publish "$PSScriptRoot/RenderPool.csproj" --artifacts-path $build -c Release -r win-x64 --self-contained -p:EnableProjectDataOnBuild=false -p:OutputType=WinExe -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -p:DebugType=None -o "$build/out"
if ($LASTEXITCODE) { throw 'Worker publish failed' }
$fresh = "$build/out/RenderPool.exe"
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
if ((Get-FileHash $fresh).Hash -ne (Get-FileHash "$out/RenderPool.exe").Hash) { throw 'Worker copy mismatch' }
$worker = [IO.File]::ReadAllBytes("$PWD/$out/RenderPool.exe")
if ([BitConverter]::ToUInt16($worker,([BitConverter]::ToInt32($worker,60)+92)) -ne 2) { throw 'Console workers are not permitted' }
$files['RenderPool.exe'] = (Get-FileHash "$out/RenderPool.exe").Hash.ToLowerInvariant()
if (@(Get-ChildItem $out -Force).Count -ne $files.Count) { throw 'Unexpected approval resources' }
$manifest = @{workspace="";files=$files} | ConvertTo-Json
[IO.File]::WriteAllText("$PWD/src-tauri/approval-manifest.json", $manifest)
$manifest
