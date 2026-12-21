$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$desktop = [Environment]::GetFolderPath('DesktopDirectory')
$link = Join-Path $desktop 'MADE IN AI.lnk'
$exe = Join-Path $root 'node_modules\electron\dist\electron.exe'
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
$shortcut.TargetPath = $exe
$shortcut.Arguments = '"' + $root + '"'
$shortcut.WorkingDirectory = $root
$shortcut.IconLocation = "$icon,0"
$shortcut.Description = $description
$shortcut.Save()
$check = $shell.CreateShortcut($link)
if ($check.TargetPath -ne $exe -or $check.Arguments -ne $shortcut.Arguments) { throw 'Shortcut verification failed.' }
Write-Host "Desktop shortcut ready: $link"
