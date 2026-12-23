# Next.js RC1 CAC — stack tc-erp-isolated-cac (54431/54432), puerto :3002
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$workdir = Join-Path $root '.supabase-isolated-cac-work'
$port = if ($env:TC_ERP_CAC_QA_PORT) { $env:TC_ERP_CAC_QA_PORT } else { '3002' }

& (Join-Path $PSScriptRoot 'assert-isolated-cac-supabase-target.ps1') -Workdir (Join-Path $root 'supabase\isolated-cac')

$prevEap = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
$statusRaw = (npx supabase status --workdir $workdir -o json 2>&1 | Out-String)
$ErrorActionPreference = $prevEap
$jsonStart = $statusRaw.IndexOf('{')
$jsonEnd = $statusRaw.LastIndexOf('}')
if ($jsonStart -lt 0 -or $jsonEnd -le $jsonStart) {
  throw 'CAC isolated Supabase not running. Run: npm run supabase:cac-isolated:reset'
}
$status = ($statusRaw.Substring($jsonStart, $jsonEnd - $jsonStart + 1) | ConvertFrom-Json)

$api = $status.API_URL.Trim().TrimEnd('/')
if ($api -ne 'http://127.0.0.1:54431') {
  throw "Unexpected CAC isolated API_URL: $api"
}

$env:NEXT_PUBLIC_SUPABASE_URL = $api
$env:NEXT_PUBLIC_SUPABASE_ANON_KEY = $status.ANON_KEY
$env:SUPABASE_SERVICE_ROLE_KEY = $status.SERVICE_ROLE_KEY
$env:ISOLATED_SUPABASE_URL = $api
$env:ISOLATED_SUPABASE_ANON_KEY = $status.ANON_KEY
$env:ISOLATED_SUPABASE_SERVICE_ROLE_KEY = $status.SERVICE_ROLE_KEY
$env:CAC_ISOLATED_SUPABASE_URL = $api
$env:CLASSIFY_FULL_DATABASE_URL = $status.DB_URL
$env:NEXT_PUBLIC_TC_ERP_RUNTIME_PROFILE = 'isolated-cac-qa'
$env:LAB_GATE_E2E_BASE_URL = "http://127.0.0.1:$port"
$env:NEXT_DIST_DIR = '.next-isolated-cac'
Remove-Item Env:NEXT_PUBLIC_SUPABASE_PROJECT_REF -ErrorAction SilentlyContinue

& (Join-Path $PSScriptRoot 'assert-qa-cac-isolated-env.ps1') -IsolatedApiUrl $api -ExpectedNextPort $port

$envFile = Join-Path $root '.env.isolated-cac.qa'
@"
NEXT_PUBLIC_SUPABASE_URL=$api
NEXT_PUBLIC_SUPABASE_ANON_KEY=$($status.ANON_KEY)
SUPABASE_SERVICE_ROLE_KEY=$($status.SERVICE_ROLE_KEY)
ISOLATED_SUPABASE_URL=$api
ISOLATED_SUPABASE_ANON_KEY=$($status.ANON_KEY)
ISOLATED_SUPABASE_SERVICE_ROLE_KEY=$($status.SERVICE_ROLE_KEY)
CAC_ISOLATED_SUPABASE_URL=$api
CLASSIFY_FULL_DATABASE_URL=$($status.DB_URL)
NEXT_PUBLIC_TC_ERP_RUNTIME_PROFILE=isolated-cac-qa
LAB_GATE_E2E_BASE_URL=http://127.0.0.1:$port
NEXT_DIST_DIR=.next-isolated-cac
"@ | Set-Content -Encoding utf8 $envFile

Write-Host "TC-ERP CAC QA → http://127.0.0.1:$port | Supabase $api | DB 127.0.0.1:54432"

Push-Location $root
if ($env:TC_ERP_QA_CLEAN -eq '1') {
  Remove-Item -Recurse -Force (Join-Path $root '.next-isolated-cac') -ErrorAction SilentlyContinue
}
$env:DOTENV_CONFIG_PATH = $envFile
$env:DOTENV_CONFIG_OVERRIDE = 'true'
npx next dev --webpack -p $port
$code = $LASTEXITCODE
Pop-Location
exit $code