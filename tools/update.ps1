param([string]$Zip)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

if (-not $Zip) {
  $dl = Join-Path $env:USERPROFILE 'Downloads'
  $f = Get-ChildItem -Path $dl -Filter 'made-in-ai-app*.zip' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if (-not $f) { Write-Host 'No made-in-ai-app*.zip found in Downloads. Drag the zip onto UPDATE.bat instead.'; exit 1 }
  $Zip = $f.FullName
}
Write-Host "Update file: $Zip"

$tmp = Join-Path $env:TEMP ('mia_' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tmp | Out-Null
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [IO.Compression.ZipFile]::OpenRead($Zip)
try {
  $rootFull = [IO.Path]::GetFullPath($tmp)
  foreach ($entry in $archive.Entries) {
    $dest = [IO.Path]::GetFullPath((Join-Path $tmp $entry.FullName))
    if (-not ($dest.StartsWith($rootFull + [IO.Path]::DirectorySeparatorChar) -or $dest -eq $rootFull)) {
      throw 'Invalid update package.'
    }
    if ([string]::IsNullOrEmpty($entry.Name)) {
      New-Item -ItemType Directory -Path $dest -Force | Out-Null
      continue
    }
    $parent = Split-Path -Parent $dest
    if ($parent) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }
    [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $dest, $true)
  }
} finally {
  $archive.Dispose()
}
$src = $tmp
if (-not (Test-Path (Join-Path $src 'package.json'))) {
  $sub = Get-ChildItem $src -Directory | Where-Object { Test-Path (Join-Path $_.FullName 'package.json') } | Select-Object -First 1
  if ($sub) { $src = $sub.FullName }
}
if (-not (Test-Path (Join-Path $src 'package.json'))) { Write-Host 'This is not a valid MADE IN AI package.'; exit 1 }

$installed = Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw | ConvertFrom-Json
$incoming = Get-Content -LiteralPath (Join-Path $src 'package.json') -Raw | ConvertFrom-Json
if ($incoming.name -ne $installed.name -or !$incoming.version -or
    [version]$incoming.version -lt [version]$installed.version) {
  throw "Update rejected. Use MADE IN AI $($installed.version) or newer."
}
foreach ($item in @('src\App.tsx', 'package-lock.json', 'index.html', 'main.js', 'preload.js', 'vite.config.mts', 'electron\providers.js', 'public\icon.png')) {
  if (!(Test-Path -LiteralPath (Join-Path $src $item) -PathType Leaf)) { throw "Incomplete update. Missing $item" }
}

function Hash($p) { if (Test-Path $p) { (Get-FileHash $p -Algorithm SHA256).Hash } else { '' } }
$pk0 = Hash 'package.json'
$lock0 = Hash 'package-lock.json'
$rq0 = Hash 'backend\requirements.txt'

$bk = Join-Path $root ('.backup\' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
robocopy $root $bk /E /XD node_modules .venv .backup .git dist release /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { throw 'Backup failed. Update cancelled.' }

robocopy $src $root /E /XD node_modules .venv .backup .git dist release /XF UPDATE.bat /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { Write-Host 'Copy failed.'; exit 1 }
Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue

if ((Hash 'package.json') -ne $pk0 -or (Hash 'package-lock.json') -ne $lock0) {
  Write-Host 'App packages changed. Running npm ci...'
  npm ci --include=dev --no-fund
  if ($LASTEXITCODE -ne 0) { exit 1 }
}
if ((Hash 'backend\requirements.txt') -ne $rq0) {
  Remove-Item '.venv\.ready' -ErrorAction SilentlyContinue
  Write-Host 'Python requirements changed. START.bat will install them.'
}

Get-ChildItem (Join-Path $root '.backup') -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '^\d{8}-\d{6}$' } | Sort-Object Name -Descending | Select-Object -Skip 5 | Remove-Item -Recurse -Force
$statusFile = Join-Path $root '.backup\update-state.json'
$receipt = @{ version = $installed.version; pending = $true } | ConvertTo-Json -Compress
[IO.File]::WriteAllText($statusFile, $receipt)
Write-Host 'Update complete.'
exit 0
