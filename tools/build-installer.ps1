param([string]$Output, [string]$Revision = 'HEAD')
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
if (!$Output) { $Output = Join-Path $root 'release' }
New-Item -ItemType Directory -Path $Output -Force | Out-Null
$zip = Join-Path $Output "made-in-ai-app-$version.zip"
$exe = Join-Path $Output "MADE-IN-AI-Setup-$version.exe"
git archive --format=zip --output="$zip" $Revision
if ($LASTEXITCODE) { throw 'Archive failed' }
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$launcher = Join-Path $Output 'launcher.bin'
& $csc /nologo /target:winexe /platform:x64 /optimize+ /win32icon:build\icon.ico /r:System.Windows.Forms.dll "/out:$launcher" tools\Launcher.cs
if ($LASTEXITCODE) { throw 'Launcher compilation failed' }
& $csc /nologo /target:winexe /platform:x64 /optimize+ /win32icon:build\icon.ico /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll "/resource:$zip,source.zip" "/resource:$launcher,launcher.exe" "/resource:build\license.txt,license.txt" "/out:$exe" tools\Setup.cs
if ($LASTEXITCODE) { throw 'Compiler failed' }
$check = Start-Process -FilePath $exe -ArgumentList '--verify' -WindowStyle Hidden -PassThru -Wait
if ($check.ExitCode -ne 0) { throw 'Archive verification failed' }
Get-FileHash -LiteralPath $exe -Algorithm SHA256
