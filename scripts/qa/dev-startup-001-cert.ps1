# DEV-STARTUP-001 — cinco ciclos start / Ready / HTTP / Ctrl+C / puerto libre.
# Cada `npm run dev` corre en una consola propia para que Ctrl+C no detenga este certificador.
$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
if (-not (Test-Path (Join-Path $root 'package.json'))) {
  $root = (Get-Location).Path
}
Set-Location $root

$outDir = Join-Path $root 'artifacts'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$logPath = Join-Path $outDir 'dev-startup-001-cert.log'
$jsonPath = Join-Path $outDir 'dev-startup-001-cert.json'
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
    $code = Get-HttpStatus
    if ($code -ge 200 -and $code -lt 500) { return $true }
    Start-Sleep -Seconds 2
  }
  return $false
}

function Start-DevConsole($logFile) {
  if (Test-Path $logFile) { Remove-Item $logFile -Force }
  if (Test-Path "$logFile.err") { Remove-Item "$logFile.err" -Force }
  return Start-Process -FilePath 'npm.cmd' -ArgumentList 'run','dev' -WorkingDirectory $root -RedirectStandardOutput $logFile -RedirectStandardError "$logFile.err" -PassThru -WindowStyle Hidden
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

function Invoke-NpmCapture([string[]]$NpmArgs, [int]$TimeoutSec = 120) {
  $stdout = Join-Path $outDir ("npm-capture-{0}.out" -f [guid]::NewGuid().ToString('n'))
  $stderr = "$stdout.err"
  $p = Start-Process -FilePath 'npm.cmd' -ArgumentList $NpmArgs -WorkingDirectory $root -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru -WindowStyle Hidden
  $exited = $p.WaitForExit($TimeoutSec * 1000)
  if (-not $exited) {
    try { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue } catch { }
    return @{ Output = 'TIMEOUT'; Code = 124 }
  }
  $output = ''
  if (Test-Path $stdout) { $output += Get-Content $stdout -Raw -ErrorAction SilentlyContinue }
  if (Test-Path $stderr) { $output += Get-Content $stderr -Raw -ErrorAction SilentlyContinue }
  return @{ Output = "$output"; Code = $p.ExitCode }
}

function Stop-LeftoverTcErp {
  if (Get-ListenPid) {
    $stopped = Invoke-NpmCapture @('run','dev:stop')
    Write-Host $stopped.Output
  }
}

# Precheck: only stop leftover TC-ERP. Never kill a foreign occupant.
$pre = Get-ListenPid
if ($pre) {
  $statusJson = (Invoke-NpmCapture @('run','dev:status')).Output
  if ($statusJson -match '"kind": "foreign"') {
    Add-Step 'PRECHECK' $false "puerto 3000 ocupado por proceso ajeno PID $pre"
    $payload = @{ verdict = 'FAIL'; steps = $steps; ts = (Get-Date).ToString('o') }
    $payload | ConvertTo-Json -Depth 5 | Set-Content -Path $jsonPath -Encoding UTF8
    exit 1
  }
  Stop-LeftoverTcErp
}

for ($i = 1; $i -le 5; $i++) {
  $log = Join-Path $outDir "dev-startup-001-cycle-$i.log"
  $p = Start-DevConsole $log
  $ready = Wait-Ready $log 300
  Add-Step "C$i-READY" $ready "pid=$($p.Id) listenPid=$(Get-ListenPid)"
  $code = Get-HttpStatus
  $httpOk = $code -ge 200 -and $code -lt 500
  Add-Step "C$i-HTTP" $httpOk "status=$code"
  $free = Stop-DevCtrlC $p.Id
  Add-Step "C$i-CTRL-C-PORT-FREE" $free "listenPid=$(Get-ListenPid)"
  if (-not $free) { Stop-LeftoverTcErp }
  if (-not ($ready -and $httpOk -and $free)) { break }
}

# Duplicate start
$log = Join-Path $outDir 'dev-startup-001-dup.log'
$p = Start-DevConsole $log
$ready = Wait-Ready $log 300
Add-Step 'DUP-BASE-READY' $ready "pid=$($p.Id) listenPid=$(Get-ListenPid)"
$dup = Invoke-NpmCapture @('run','dev')
$dupOut = $dup.Output
$dupOk = ($dup.Code -eq 0) -and ($dupOut -match 'ya está en ejecución') -and ($dupOut -notmatch 'EADDRINUSE')
Add-Step 'DUP-START' $dupOk ($dupOut.Substring(0, [Math]::Min(240, $dupOut.Length)).Replace("`r", ' ').Replace("`n", ' '))
$free = Stop-DevCtrlC $p.Id
Add-Step 'DUP-PORT-FREE' $free "listenPid=$(Get-ListenPid)"
if (-not $free) { Stop-LeftoverTcErp }

# Foreign port: report conflict and leave the other process alive
$foreignJs = Join-Path $outDir 'dev-startup-001-foreign-server.cjs'
Set-Content -Path $foreignJs -Value 'require("http").createServer((q,s)=>{s.end("foreign-app")}).listen(3000,"0.0.0.0")' -Encoding ASCII
$foreign = Start-Process -FilePath 'node' -ArgumentList $foreignJs -PassThru -WindowStyle Hidden
$foreignReady = $false
$foreignDeadline = (Get-Date).AddSeconds(15)
while ((Get-Date) -lt $foreignDeadline) {
  $body = & curl.exe -s --max-time 2 'http://127.0.0.1:3000/'
  if ("$body" -match 'foreign-app') { $foreignReady = $true; break }
  Start-Sleep -Milliseconds 400
}
$foreignRun = Invoke-NpmCapture @('run','dev') 180
$foreignOut = $foreignRun.Output
$still = $false
try {
  $body = & curl.exe -s --max-time 5 'http://127.0.0.1:3000/'
  $still = "$body" -match 'foreign-app'
} catch { }
$foreignOk = $foreignReady -and ($foreignRun.Code -eq 2) -and ($foreignOut -match 'otra aplicación') -and $still
Add-Step 'FOREIGN-PORT' $foreignOk ("ready=$foreignReady code=$($foreignRun.Code) " + $foreignOut.Substring(0, [Math]::Min(200, $foreignOut.Length)).Replace("`r", ' ').Replace("`n", ' '))
Stop-Process -Id $foreign.Id -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 1
if (Get-ListenPid) { Stop-LeftoverTcErp }

# Restart
$rstLog = Join-Path $outDir 'dev-startup-001-restart.log'
if (Test-Path $rstLog) { Remove-Item $rstLog -Force }
$rp = Start-Process -FilePath 'npm.cmd' -ArgumentList 'run','dev:restart' -WorkingDirectory $root -RedirectStandardOutput $rstLog -RedirectStandardError "$rstLog.err" -PassThru -WindowStyle Hidden
$rstReady = Wait-Ready $rstLog 300
$rstCode = Get-HttpStatus
Add-Step 'RESTART' ($rstReady -and $rstCode -ge 200 -and $rstCode -lt 500) "ready=$rstReady http=$rstCode listenPid=$(Get-ListenPid)"
$rstFree = Stop-DevCtrlC $rp.Id
Add-Step 'RESTART-PORT-FREE' $rstFree "listenPid=$(Get-ListenPid)"
if (-not $rstFree) { Stop-LeftoverTcErp }

$failed = @($steps | Where-Object { -not $_.pass }).Count -gt 0
$payload = @{
  verdict = $(if ($failed) { 'FAIL' } else { 'PASS' })
  steps = $steps
  ts = (Get-Date).ToString('o')
}
$payload | ConvertTo-Json -Depth 5 | Set-Content -Path $jsonPath -Encoding UTF8
if ($failed) { exit 1 }
exit 0
