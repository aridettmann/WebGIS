# Web GIS: the setup window (docs/dev/coworker-setup.md). Opened, hidden (no black window), by "Install or update Web
# GIS" (a .vbs) in the team folder's Install folder, or by "INSTALL Web GIS" one folder up. It:
#   1. waits until OneDrive has brought the install set to this laptop (manifest.json can be read);
#   2. stops a Web GIS that runs (so nothing is locked; the keep-running watchdog leaves it stopped);
#   3. the first time, unpacks node.zip into %USERPROFILE%\WebGIS\node (Windows' own tar.exe), waiting for it to arrive;
#   4. runs installer.mjs hidden, waiting for files still syncing, and shows how far it is (the installer writes
#      private\setup-status.json); the installer then makes the shortcuts and opens Web GIS.
# Closing the window stops the setup; double-clicking again carries on where it stopped. No administrator rights.
# What happens is also kept in %USERPROFILE%\WebGIS\private\logs\launcher.log. WEBGIS_INSTALL_DIR installs elsewhere.
param([string]$Source = $PSScriptRoot)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

$Source = (Resolve-Path -LiteralPath $Source).Path.TrimEnd('\')
$Dest = if ($env:WEBGIS_INSTALL_DIR) { $env:WEBGIS_INSTALL_DIR } else { Join-Path $env:USERPROFILE 'WebGIS' }
$Node = Join-Path $Dest 'node\node.exe'
$Launch = Join-Path $Dest 'app\launch.mjs'
$Logs = Join-Path $Dest 'private\logs'
$StatusFile = Join-Path $Dest 'private\setup-status.json'
$Tar = Join-Path $env:SystemRoot 'System32\tar.exe'

function Write-Log([string]$line) {
  try {
    New-Item -ItemType Directory -Force -Path $Logs | Out-Null
    Add-Content -LiteralPath (Join-Path $Logs 'launcher.log') -Value ("{0} [setup] {1}" -f (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss.fffZ'), $line) -Encoding UTF8
  } catch { }
}

function Format-GB([double]$b) { '{0:N1} GB' -f ($b / 1e9) }

# --- The window ---------------------------------------------------------------------------------------------------
$form = New-Object System.Windows.Forms.Form
$form.Text = 'Web GIS setup'
$form.ClientSize = New-Object System.Drawing.Size(600, 380)
$form.StartPosition = 'CenterScreen'
$form.FormBorderStyle = 'FixedDialog'
$form.MaximizeBox = $false
$form.AutoScaleMode = 'Dpi'
$form.Font = New-Object System.Drawing.Font('Segoe UI', 9.5)
$icon = Join-Path $Source 'webgis.ico'
if (Test-Path -LiteralPath $icon) { try { $form.Icon = New-Object System.Drawing.Icon($icon) } catch { } }

$title = New-Object System.Windows.Forms.Label
$title.Text = 'Setting up Web GIS'
$title.Font = New-Object System.Drawing.Font('Segoe UI', 15, [System.Drawing.FontStyle]::Bold)
$title.SetBounds(20, 14, 560, 34)
$form.Controls.Add($title)

$status = New-Object System.Windows.Forms.Label
$status.SetBounds(20, 52, 560, 44)
$form.Controls.Add($status)

$bar = New-Object System.Windows.Forms.ProgressBar
$bar.SetBounds(20, 100, 560, 20)
$bar.Style = 'Marquee'
$bar.MarqueeAnimationSpeed = 30
$form.Controls.Add($bar)

$details = New-Object System.Windows.Forms.TextBox
$details.Multiline = $true
$details.ReadOnly = $true
$details.ScrollBars = 'Vertical'
$details.BackColor = [System.Drawing.Color]::White
$details.SetBounds(20, 132, 560, 186)
$form.Controls.Add($details)

$logsButton = New-Object System.Windows.Forms.Button
$logsButton.Text = 'Open the log folder'
$logsButton.SetBounds(20, 332, 150, 32)
$logsButton.Visible = $false
$logsButton.Add_Click({ New-Item -ItemType Directory -Force -Path $Logs | Out-Null; Start-Process explorer.exe -ArgumentList "`"$Logs`"" })
$form.Controls.Add($logsButton)

$closeButton = New-Object System.Windows.Forms.Button
$closeButton.Text = 'Stop'
$closeButton.SetBounds(480, 332, 100, 32)
$closeButton.Add_Click({ $form.Close() })
$form.Controls.Add($closeButton)

$script:extra = @()
function Set-Status([string]$text, [string[]]$lines = $null) {
  $status.Text = $text
  if ($null -ne $lines) {
    $all = @($script:extra) + @($lines)
    $details.Lines = $all
    $details.SelectionStart = $details.Text.Length
    $details.ScrollToCaret()
  }
}
function Add-Line([string]$line) {
  $script:extra = @($script:extra) + $line
  Write-Log $line
  Set-Status $status.Text @()
}

# --- Hidden helpers -----------------------------------------------------------------------------------------------
function Start-Hidden([string]$exe, [string[]]$arguments, [hashtable]$envs = @{}) {
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $exe
  $psi.Arguments = ($arguments | ForEach-Object { '"' + ($_ -replace '"', '\"') + '"' }) -join ' '
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $psi.WorkingDirectory = $Dest
  foreach ($k in $envs.Keys) { $psi.EnvironmentVariables[$k] = [string]$envs[$k] }
  [System.Diagnostics.Process]::Start($psi)
}

# --- The steps, one timer tick at a time (the window stays responsive) --------------------------------------------
$script:state = 'manifest'
$script:proc = $null
$script:nextTry = [DateTime]::MinValue
$script:done = $false
$script:closeAt = $null

function Step {
  if ([DateTime]::Now -lt $script:nextTry) { return }
  switch ($script:state) {
    'manifest' {
      $m = $null
      try { $m = [IO.File]::ReadAllText((Join-Path $Source 'manifest.json')) | ConvertFrom-Json } catch { }
      if ($m -and $m.files) {
        Add-Line "Install set version $($m.version) found in $Source."
        Add-Line "Web GIS goes in your own folder: $Dest (no administrator rights needed)."
        New-Item -ItemType Directory -Force -Path $Dest | Out-Null
        $script:state = 'stop'
      } else {
        Set-Status 'Waiting for OneDrive to bring the Web GIS folder to this laptop. This can take a few minutes; leave this window open.'
        $script:nextTry = [DateTime]::Now.AddSeconds(3)
      }
    }
    'stop' {
      if ((Test-Path -LiteralPath $Node) -and (Test-Path -LiteralPath $Launch)) {
        Set-Status 'Closing Web GIS while it is updated ...'
        $script:proc = Start-Hidden $Node @($Launch, 'stop')
        $script:state = 'stopping'
      } else { $script:state = 'node' }
    }
    'stopping' {
      if ($script:proc.HasExited) { $script:state = 'node' }
    }
    'node' {
      if (Test-Path -LiteralPath $Node) { $script:state = 'install'; return }
      $zip = Join-Path $Source 'node.zip'
      if (-not (Test-Path -LiteralPath $zip)) {
        Set-Status 'Waiting for OneDrive to bring node.zip (the program that runs Web GIS) to this laptop ...'
        $script:nextTry = [DateTime]::Now.AddSeconds(5)
        return
      }
      Set-Status 'Unpacking the program that runs Web GIS (OneDrive may download it first) ...'
      New-Item -ItemType Directory -Force -Path (Join-Path $Dest 'node') | Out-Null
      $script:proc = Start-Hidden $Tar @('-xf', $zip, '-C', (Join-Path $Dest 'node'))
      $script:state = 'unpacking'
    }
    'unpacking' {
      if (-not $script:proc.HasExited) { return }
      if (Test-Path -LiteralPath $Node) {
        Add-Line 'The program that runs Web GIS is unpacked.'
        $script:state = 'install'
      } else {
        Set-Status 'node.zip is still arriving from OneDrive; trying again in a moment ...'
        $script:state = 'node'
        $script:nextTry = [DateTime]::Now.AddSeconds(15)
      }
    }
    'install' {
      Remove-Item -LiteralPath $StatusFile -Force -ErrorAction SilentlyContinue
      Set-Status 'Installing Web GIS ...'
      $script:proc = Start-Hidden $Node @((Join-Path $Source 'installer.mjs'), $Source, $Dest) @{ WEBGIS_STATUS_FILE = $StatusFile; WEBGIS_WAIT_FOR_SYNC = '1'; WEBGIS_INSTALL_DIR = $Dest }
      $script:state = 'installing'
    }
    'installing' {
      $s = $null
      try { $s = [IO.File]::ReadAllText($StatusFile) | ConvertFrom-Json } catch { }
      if ($s) {
        $total = [double]$s.total
        $doneBytes = [double]$s.done
        if ($total -gt 0) {
          $bar.Style = 'Continuous'
          $bar.Maximum = 1000
          $bar.Value = [Math]::Max(0, [Math]::Min(1000, [int](1000 * $doneBytes / $total)))
        }
        $text = switch ($s.phase) {
          'waiting' { "Waiting for OneDrive to bring the rest to this laptop: $(Format-GB $doneBytes) of $(Format-GB $total) in. Leave this window open; it carries on by itself." }
          'copying' { "Copying the map data: $(Format-GB $doneBytes) of $(Format-GB $total). The first time takes 15-60 minutes; you can keep working." }
          default { 'Installing Web GIS ...' }
        }
        Set-Status $text @($s.lines)
      }
      if (-not $script:proc.HasExited) { return }
      $script:proc.WaitForExit()
      $code = $script:proc.ExitCode
      $bar.Style = 'Continuous'
      $bar.Maximum = 1000
      $script:done = $true
      $closeButton.Text = 'Close'
      if ($code -eq 0) {
        $bar.Value = 1000
        $title.Text = 'Web GIS is ready'
        Set-Status 'Web GIS is installed and opening. From now on open it from the Start menu (press the Windows key and type webgis) or with the Web GIS icon on the Desktop.'
        Write-Log 'setup finished'
        $script:closeAt = [DateTime]::Now.AddSeconds(20)
      } elseif ($code -eq 2) {
        $title.Text = 'Web GIS is installed, with a note'
        Set-Status 'Web GIS opened, but something needs attention (see below). Double-click "Install or update Web GIS" again later to finish.'
        $logsButton.Visible = $true
        Write-Log 'setup finished with a note (code 2)'
      } else {
        $title.Text = 'Web GIS could not be set up'
        Set-Status 'Something went wrong (see below). Double-click "Install or update Web GIS" again to carry on; if it happens again, send the owner of the app launcher.log from the log folder.'
        $logsButton.Visible = $true
        Write-Log "setup stopped (code $code)"
      }
      $script:state = 'finished'
    }
    'finished' {
      if ($script:closeAt -and [DateTime]::Now -gt $script:closeAt) { $form.Close() }
    }
  }
}

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 700
$timer.Add_Tick({
  try { Step } catch {
    $timer.Stop()
    $script:done = $true
    $title.Text = 'Web GIS could not be set up'
    $closeButton.Text = 'Close'
    $logsButton.Visible = $true
    Add-Line "The setup stopped: $($_.Exception.Message)"
    Set-Status 'Something went wrong (see below). Double-click "Install or update Web GIS" again to carry on.'
  }
})

$form.Add_FormClosing({
  param($sender, $e)
  if ($script:done) { return }
  $answer = [System.Windows.Forms.MessageBox]::Show('Stop setting up Web GIS? Nothing is lost: double-click "Install or update Web GIS" again later and it carries on where it stopped.', 'Web GIS', 'YesNo', 'Question')
  if ($answer -ne 'Yes') { $e.Cancel = $true; return }
  if ($script:proc -and -not $script:proc.HasExited) { try { $script:proc.Kill() } catch { } }
  Write-Log 'setup stopped by the person (window closed)'
})

$form.Add_Shown({ Write-Log "setup window opened for $Source"; Step; $timer.Start() })
[void]$form.ShowDialog()
$timer.Stop()
exit 0
