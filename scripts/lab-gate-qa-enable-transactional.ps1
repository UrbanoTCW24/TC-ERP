# Habilita transactional_gate_authorized en stack QA aislado (requiere guard lab_gate.qa_tx=1).
param(
  [ValidateSet('on', 'off')]
  [string]$Mode = 'on'
)

$ErrorActionPreference = 'Stop'
$pgUrl = $env:ISOLATED_DATABASE_URL
if (-not $pgUrl) {
  $pgUrl = 'postgresql://postgres:postgres@127.0.0.1:54332/postgres'
}

$hostName = '127.0.0.1'
$port = '54332'
$user = 'postgres'
$db = 'postgres'
$pass = 'postgres'

if ($pgUrl -match '^postgresql://([^:]+):([^@]+)@([^:/]+):(\d+)/([^?]+)') {
  $user = $matches[1]
  $pass = $matches[2]
  $hostName = $matches[3]
  $port = $matches[4]
  $db = $matches[5]
}

$flagSql = if ($Mode -eq 'on') { 'true' } else { 'false' }
# Una sola línea: psql en Windows trata saltos de línea en -c como argumentos extra e ignora -c.
$sql = "SET lab_gate.qa_tx = '1'; SELECT public.lab_gate_qa_set_transactional_authorized($flagSql::boolean);"

Write-Host "lab_gate QA transactional_gate_authorized -> $Mode ($hostName`:$port/$db)"
$prevPwd = $env:PGPASSWORD
$env:PGPASSWORD = $pass
try {
  & psql -h $hostName -p $port -U $user -d $db -v ON_ERROR_STOP=1 -c $sql
  if ($LASTEXITCODE -ne 0) {
    throw "psql salió con código $LASTEXITCODE"
  }
}
finally {
  if ($null -eq $prevPwd) {
    Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
  }
  else {
    $env:PGPASSWORD = $prevPwd
  }
}