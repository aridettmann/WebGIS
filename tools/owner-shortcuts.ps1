# Web GIS on the owner's laptop: the same way in as coworkers have (owner, 3 Dec 2026: "can you also make it so that is
# how I interact with it as well"). Makes, for this Windows user only (no administrator rights):
#   - Desktop\Web GIS.lnk                           (replaces the existing one; that one is copied to
#                                                    <repo>\logs\shortcut-backup\ first)
#   - Start menu\Programs\WebGIS.lnk                (press the Windows key and type webgis; the same name coworkers get)
# Both show the Web GIS icon (tools\coworker\icon\webgis.ico) and run tools\owner-open.vbs through wscript.exe: no
# black window. That opens the live app of this repo (port 8800) in its own Edge app window, starting it hidden first
# ("Start Web GIS.cmd") if it is not running. Running this again makes the same two shortcuts again (never two).
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\owner-shortcuts.ps1 [-DryRun] [-Repo <folder>]
#
# -DryRun only says what it would do. -Repo: the checkout the shortcuts open (default: the one this script is in; run
# it from the main checkout, C:\Users\ari.dettmann_bec\code\web-gis, not from a worktree).
param(
  [string]$Repo = (Split-Path -Parent $PSScriptRoot),
  [switch]$DryRun
)
$ErrorActionPreference = 'Stop'
$Repo = (Resolve-Path -LiteralPath $Repo).Path.TrimEnd('\')
$opener = Join-Path $Repo 'tools\owner-open.vbs'
$icon = Join-Path $Repo 'tools\coworker\icon\webgis.ico'
$start = Join-Path $Repo 'Start Web GIS.cmd'
foreach ($f in @($opener, $icon, $start)) {
  if (-not (Test-Path -LiteralPath $f)) { throw "Not found: $f. Run this from a checkout that has the setup-link changes." }
}
if (Test-Path -LiteralPath (Join-Path $Repo '.git') -PathType Leaf) {
  Write-Warning "$Repo is a git worktree, not the main checkout: the shortcuts would open this worktree's app."
}

$wscript = Join-Path $env:SystemRoot 'System32\wscript.exe'
$arguments = "//B //NoLogo `"$opener`""
$desktop = [Environment]::GetFolderPath('Desktop')
$programs = [Environment]::GetFolderPath('Programs')
$links = @(
  @{ Path = (Join-Path $desktop 'Web GIS.lnk'); Description = 'Open Web GIS (wind farm prospecting map)' },
  @{ Path = (Join-Path $programs 'WebGIS.lnk'); Description = 'Open Web GIS (wind farm prospecting map, webgis)' }
)

Write-Output "Shortcuts for $Repo"
Write-Output "  target:  $wscript $arguments"
Write-Output "  icon:    $icon"
foreach ($l in $links) {
  $exists = Test-Path -LiteralPath $l.Path
  if ($DryRun) {
    Write-Output ("  would {0} {1}" -f ($(if ($exists) { 'replace' } else { 'make' })), $l.Path)
    continue
  }
  if ($exists) {
    $backup = Join-Path $Repo 'logs\shortcut-backup'
    New-Item -ItemType Directory -Force -Path $backup | Out-Null
    $copy = Join-Path $backup ('{0} {1}.lnk' -f [IO.Path]::GetFileNameWithoutExtension($l.Path), (Get-Date -Format 'yyyyMMdd-HHmmss'))
    Copy-Item -LiteralPath $l.Path -Destination $copy
    Write-Output "  kept a copy of the old one: $copy"
  }
  $shell = New-Object -ComObject WScript.Shell
  $s = $shell.CreateShortcut($l.Path)
  $s.TargetPath = $wscript
  $s.Arguments = $arguments
  $s.WorkingDirectory = $Repo
  $s.IconLocation = "$icon,0"
  $s.Description = $l.Description
  $s.WindowStyle = 7
  $s.Save()
  Write-Output "  made $($l.Path)"
}
if (-not $DryRun) {
  Write-Output 'Done. Press the Windows key and type webgis, or use Web GIS on the Desktop. (Windows may take a minute to show the new icon.)'
}
