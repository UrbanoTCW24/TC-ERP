# DEV-STARTUP-001 — casos extra: puerto ajeno y reinicio controlado.
$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
if (-not (Test-Path (Join-Path $root 'package.json'))) { $root = (Get-Location).Path }
Set-Location $root
$outDir = Join-Path $root 'artifacts'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$logPath = Join-Path $outDir 'dev-startup-001-extra.log'
$jsonPath = Join-Path $outDir 'dev-startup-001-extra.json'
$steps = @()
if (Test-Path $logPath) { Remove-Item $logPath -Force }

function Add-Step($id, $pass, $detail) {
  $script:steps += [pscustomobject]@{ id = $id; pass = [bool]$pass; detail = "$detail" }
  $tag = if ($pass) { 'PASS' } else { 'FAIL' }
  $line = "$tag $id — $detail"
  Write-Host $line
  Add-Content -Path $logPath -Value $line
}

function Get-ListenPid {
  $line = netstat -ano -p tcp | Select-String 'LISTENING' | Select-String ':3000' | Select-Object -First 1
  if (-not $line) { return $null }
  $parts = ($line.ToString() -split '\s+') | Where-Object { $_ }
  return [int]$parts[-1]
}

function Get-HttpStatus {
  $code = & curl.exe -s -o NUL -w '%{http_code}' --max-time 300 'http://127.0.0.1:3000/'
  if (-not $code -or $code -eq '000') { return 0 }
  return [int]$code
}

function Wait-Ready($logFile, $timeoutSec) {
  $deadline = (Get-Date).AddSeconds($timeoutSec)
  while ((Get-Date) -lt $deadline) {
    if (Test-Path $logFile) {
      $txt = Get-Content $logFile -Raw -ErrorAction SilentlyContinue
      if ($txt -match 'Ready in|✓ Ready') { return $true }
    }
    Start-Sleep -Seconds 2
  }
  return $false
}

function Stop-DevCtrlC($procId) {
  & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $root 'scripts\qa\send-console-ctrl-c.ps1') -ProcessId $procId
  $deadline = (Get-Date).AddSeconds(30)
  while ((Get-Date) -lt $deadline) {
    if (-not (Get-ListenPid)) { return $true }
    Start-Sleep -Milliseconds 400
  }
  return -not (Get-ListenPid)
}

if (Get-ListenPid) {
  Add-Step 'PRECHECK' $false "puerto 3000 ocupado PID $(Get-ListenPid)"
} else {
  Add-Step 'PRECHECK' $true 'puerto 3000 libre'
}

$foreignJs = Join-Path $outDir 'dev-startup-001-foreign-server.cjs'
Set-Content -Path $foreignJs -Value 'require("http").createServer((q,s)=>{s.end("foreign-app")}).listen(3000,"0.0.0.0")' -Encoding ASCII
$foreign = Start-Process -FilePath 'node' -ArgumentList $foreignJs -PassThru -WindowStyle Hidden
$foreignReady = $false
$deadline = (Get-Date).AddSeconds(15)
while ((Get-Date) -lt $deadline) {
  $body = & curl.exe -s --max-time 2 'http://127.0.0.1:3000/'
  if ("$body" -match 'foreign-app') { $foreignReady = $true; break }
  Start-Sleep -Milliseconds 400
}
$foreignOutFile = Join-Path $outDir 'dev-startup-001-foreign-dev.out'
$foreignErrFile = "$foreignOutFile.err"
$fp = Start-Process -FilePath 'npm.cmd' -ArgumentList 'run','dev' -WorkingDirectory $root -RedirectStandardOutput $foreignOutFile -RedirectStandardError $foreignErrFile -PassThru -WindowStyle Hidden
$null = $fp.Handle
$exited = $fp.WaitForExit(180000)
if (-not $exited) { Stop-Process -Id $fp.Id -Force -ErrorAction SilentlyContinue }
$exitCode = $fp.ExitCode
$foreignOut = ''
if (Test-Path $foreignOutFile) { $foreignOut += Get-Content $foreignOutFile -Raw }
if (Test-Path $foreignErrFile) { $foreignOut += Get-Content $foreignErrFile -Raw }
$still = ((& curl.exe -s --max-time 5 'http://127.0.0.1:3000/') -match 'foreign-app')
$foreignOk = $foreignReady -and $exited -and ($foreignOut -match 'otra aplicación') -and ($foreignOut -notmatch 'EADDRINUSE') -and $still
Add-Step 'FOREIGN-PORT' $foreignOk "ready=$foreignReady exited=$exited code=$exitCode still=$still listenPid=$(Get-ListenPid)"
Add-Content -Path $logPath -Value $foreignOut
Stop-Process -Id $foreign.Id -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 1

$rstLog = Join-Path $outDir 'dev-startup-001-restart.log'
if (Test-Path $rstLog) { Remove-Item $rstLog -Force }
$rp = Start-Process -FilePath 'npm.cmd' -ArgumentList 'run','dev:restart' -WorkingDirectory $root -RedirectStandardOutput $rstLog -RedirectStandardError "$rstLog.err" -PassThru -WindowStyle Hidden
$rstReady = Wait-Ready $rstLog 300
$rstCode = Get-HttpStatus
Add-Step 'RESTART' ($rstReady -and $rstCode -ge 200 -and $rstCode -lt 500) "ready=$rstReady http=$rstCode listenPid=$(Get-ListenPid)"
$rstFree = Stop-DevCtrlC $rp.Id
Add-Step 'RESTART-PORT-FREE' $rstFree "listenPid=$(Get-ListenPid)"

$failed = @($steps | Where-Object { -not $_.pass }).Count -gt 0
$payload = @{ verdict = $(if ($failed) { 'FAIL' } else { 'PASS' }); steps = $steps; ts = (Get-Date).ToString('o') }
$payload | ConvertTo-Json -Depth 5 | Set-Content -Path $jsonPath -Encoding UTF8
if ($failed) { exit 1 }
exit 0
