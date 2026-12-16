$ErrorActionPreference = 'Stop'
$out = Join-Path $env:LOCALAPPDATA 'PepperProbeBuild'
New-Item -ItemType Directory -Path $out -Force | Out-Null
$exe = Join-Path $out 'probe.exe'
$files = 'Store.cs', 'Protocol.cs', 'Scenarios.cs', 'Program.cs' | ForEach-Object { Join-Path $PSScriptRoot $_ }
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /warnaserror /optimize+ /platform:x64 /r:System.Web.Extensions.dll "/out:$exe" $files
if ($LASTEXITCODE -ne 0) { throw 'Probe compilation failed' }
Write-Output $exe
