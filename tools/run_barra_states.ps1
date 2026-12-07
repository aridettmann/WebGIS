# Downloads BARRA-R2 150 m wind for several states one after another (owner-approved 7 Dec 2026: NSW, Qld, SA, WA),
# then builds each state's wind roses (index/wind-roses-<state>.json). Meant to run detached:
#
#   Start-Process powershell -WindowStyle Hidden -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File',
#       '<repo>\tools\run_barra_states.ps1'
#
# Resumable: every month already tallied is skipped, so starting it again continues where it stopped. A second copy
# will not start while one is running (barra-wind-states.pid). Exit 2 from the downloader (the host refused: 401,
# 403, 429 or a web page) stops everything; other failures are retried three times, five minutes apart.
# Victoria's download (downloads/barra-wind) is never touched. Preliminary prospecting information only.
param(
  [string[]]$States = @('nsw', 'qld', 'sa', 'wa'),
  [string]$Node = 'C:\Users\ari.dettmann_bec\code\tools\node\node.exe',
  [string]$Log = ''
)
$repo = Split-Path $PSScriptRoot -Parent
$data = Join-Path (Split-Path $repo -Parent) 'web-gis-data'
if (-not $Log) { $Log = Join-Path $data 'downloads\barra-wind-states.log' }
$pidFile = Join-Path $data 'downloads\barra-wind-states.pid'
function Write-Log([string]$m) { Add-Content -Path $Log -Value ("{0}  {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $m) }

if (Test-Path $pidFile) {
  $old = Get-Content $pidFile -ErrorAction SilentlyContinue
  if ($old -and (Get-Process -Id ([int]$old) -ErrorAction SilentlyContinue)) { Write-Log "another run (PID $old) is still going; this one stops"; exit 3 }
}
Set-Content -Path $pidFile -Value $PID
Write-Log "start (PID $PID): states $($States -join ', ') from $repo"
$tool = Join-Path $repo 'tools\download_barra_wind.ts'
try {
  foreach ($s in $States) {
    $ok = $false
    for ($attempt = 1; $attempt -le 4; $attempt++) {
      Write-Log "$s download, attempt $attempt"
      cmd /c "`"$Node`" `"$tool`" --state $s >> `"$Log`" 2>&1"
      $code = $LASTEXITCODE
      if ($code -eq 0) { $ok = $true; break }
      if ($code -eq 2) { Write-Log "$s refused by the host (exit 2): stopping everything. Do not retry without checking."; exit 2 }
      Write-Log "$s stopped (exit $code); trying again in 5 minutes"
      Start-Sleep -Seconds 300
    }
    if (-not $ok) { Write-Log "$s failed four times: stopping. Start this script again to resume."; exit 1 }
    cmd /c "`"$Node`" `"$tool`" --state $s --build >> `"$Log`" 2>&1"
    Write-Log "$s roses built (exit $LASTEXITCODE)"
  }
  Write-Log 'all states finished'
} finally {
  Remove-Item $pidFile -ErrorAction SilentlyContinue
}
