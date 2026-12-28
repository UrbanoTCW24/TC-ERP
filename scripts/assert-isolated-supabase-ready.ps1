# Falla si el stack tc-erp-isolated-verify (54331) no está listo para QA RPC.
$ErrorActionPreference = 'Stop'
$root = if ($PSScriptRoot) { Split-Path -Parent $PSScriptRoot } else { Get-Location }
$workdir = Join-Path $root '.supabase-isolated-work'

& (Join-Path $PSScriptRoot 'assert-isolated-supabase-target.ps1') -Workdir (Join-Path $root 'supabase\isolated')

try {
  docker info 2>&1 | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'docker not running' }
} catch {
  throw 'Docker no disponible. Encienda Docker Desktop y ejecute: npm run supabase:isolated:reset'
}

$prevEap = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
$statusRaw = (npx supabase status --workdir $workdir -o json 2>&1 | Out-String)
$ErrorActionPreference = $prevEap
$jsonStart = $statusRaw.IndexOf('{')
$jsonEnd = $statusRaw.LastIndexOf('}')
if ($jsonStart -lt 0 -or $jsonEnd -le $jsonStart) {
  throw 'Supabase aislado no responde. Ejecute: npm run supabase:isolated:reset'
}
$status = ($statusRaw.Substring($jsonStart, $jsonEnd - $jsonStart + 1) | ConvertFrom-Json)
$api = $status.API_URL.Trim().TrimEnd('/')
if ($api -ne 'http://127.0.0.1:54331') {
  throw "API aislada inesperada: $api"
}
Write-Host "Isolated Supabase ready: $api (DB 54332)"