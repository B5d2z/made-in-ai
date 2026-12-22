$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$desktop = [Environment]::GetFolderPath('DesktopDirectory')
$link = Join-Path $desktop 'MADE IN AI.lnk'
$exe = Join-Path $root 'node_modules\electron\dist\electron.exe'
$launcher = Join-Path $root 'MADE IN AI.exe'
$useLauncher = Test-Path -LiteralPath $launcher -PathType Leaf
$icon = Join-Path $root 'build\icon.ico'
foreach ($file in @($exe, $icon, (Join-Path $root 'dist\renderer\index.html'))) {
    if (!(Test-Path -LiteralPath $file -PathType Leaf)) { throw "Missing $file" }
}
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($link)
$description = 'Open MADE IN AI from the project folder'
if (Test-Path -LiteralPath $link) {
    if ($shortcut.Description -ne $description) { throw "Another shortcut already exists at $link" }
}
$shortcut.TargetPath = if ($useLauncher) { $launcher } else { $exe }
$shortcut.Arguments = if ($useLauncher) { '' } else { '"' + $root + '"' }
$shortcut.WorkingDirectory = $root
$shortcut.IconLocation = "$icon,0"
$shortcut.Description = $description
$shortcut.Save()
$check = $shell.CreateShortcut($link)
if ($check.TargetPath -ne $shortcut.TargetPath -or $check.Arguments -ne $shortcut.Arguments) { throw 'Shortcut verification failed.' }
$menu = Join-Path ([Environment]::GetFolderPath('Programs')) 'MADE IN AI.lnk'
$search = $shell.CreateShortcut($menu)
$search.TargetPath = $shortcut.TargetPath
$search.Arguments = $shortcut.Arguments
$search.WorkingDirectory = $root
$search.IconLocation = "$icon,0"
$search.Description = $description
$search.Save()
Write-Host "Desktop shortcut ready: $link"
