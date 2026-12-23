# E2E JWT lab-gate — solo stack aislado (54331) + Next :3001
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$workdir = Join-Path $root '.supabase-isolated-work'
$port = if ($env:TC_ERP_QA_PORT) { $env:TC_ERP_QA_PORT } else { '3001' }

& (Join-Path $PSScriptRoot 'assert-isolated-supabase-target.ps1') -Workdir (Join-Path $root 'supabase\isolated')

$prevEap = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
$statusRaw = (npx supabase status --workdir $workdir -o json 2>&1 | Out-String)
$ErrorActionPreference = $prevEap
$jsonStart = $statusRaw.IndexOf('{')
$jsonEnd = $statusRaw.LastIndexOf('}')
if ($jsonStart -lt 0 -or $jsonEnd -le $jsonStart) {
  throw 'Isolated Supabase not running. Run: npm run supabase:isolated:reset'
}
$status = ($statusRaw.Substring($jsonStart, $jsonEnd - $jsonStart + 1) | ConvertFrom-Json)

$api = $status.API_URL.Trim().TrimEnd('/')
if ($api -ne 'http://127.0.0.1:54331') {
  throw "Unexpected isolated API_URL: $api"
}

$env:ISOLATED_SUPABASE_URL = $api
$env:ISOLATED_SUPABASE_ANON_KEY = $status.ANON_KEY
$env:ISOLATED_SUPABASE_SERVICE_ROLE_KEY = $status.SERVICE_ROLE_KEY
$env:NEXT_PUBLIC_SUPABASE_URL = $api
$env:LAB_GATE_E2E_BASE_URL = "http://127.0.0.1:$port"

$healthUrl = "http://127.0.0.1:$port/api/health"
try {
  $null = Invoke-WebRequest -Uri $healthUrl -UseBasicParsing -TimeoutSec 3
} catch {
  throw "Next.js QA no responde en $healthUrl — ejecute: npm run dev:isolated"
}

Push-Location $root
npx vitest run --config vitest.isolated.config.ts src/modules/lab-certification/application/labGatePolicyJwt.isolated.test.ts
$code = $LASTEXITCODE
Pop-Location
exit $code