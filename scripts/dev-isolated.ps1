# Next.js QA contra tc-erp-isolated-verify (54331/54332). No modifica .env.local ni detiene :3000.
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

$env:NEXT_PUBLIC_SUPABASE_URL = $api
$env:NEXT_PUBLIC_SUPABASE_ANON_KEY = $status.ANON_KEY
$env:SUPABASE_SERVICE_ROLE_KEY = $status.SERVICE_ROLE_KEY
$env:ISOLATED_SUPABASE_URL = $api
$env:ISOLATED_SUPABASE_ANON_KEY = $status.ANON_KEY
$env:ISOLATED_SUPABASE_SERVICE_ROLE_KEY = $status.SERVICE_ROLE_KEY
$env:NEXT_PUBLIC_TC_ERP_RUNTIME_PROFILE = 'isolated-qa'
$env:LAB_GATE_E2E_BASE_URL = "http://127.0.0.1:$port"
$env:NEXT_DIST_DIR = '.next-isolated'
$env:DSP_PALLET_UNIT_BOX_V1 = '1'
$env:NEXT_PUBLIC_DSP_PALLET_UNIT_BOX_V1 = '1'
$env:USE_RLS_READS = 'true'
$env:AUTHZ_ENFORCE = 'true'
# Evitar herencia accidental de proyecto prod
Remove-Item Env:NEXT_PUBLIC_SUPABASE_PROJECT_REF -ErrorAction SilentlyContinue
Remove-Item Env:SUPABASE_URL -ErrorAction SilentlyContinue
Remove-Item Env:VITE_SUPABASE_URL -ErrorAction SilentlyContinue

& (Join-Path $PSScriptRoot 'assert-qa-isolated-env.ps1')

$envFile = Join-Path $root '.env.isolated.qa'
@"
NEXT_PUBLIC_SUPABASE_URL=$api
NEXT_PUBLIC_SUPABASE_ANON_KEY=$($status.ANON_KEY)
SUPABASE_SERVICE_ROLE_KEY=$($status.SERVICE_ROLE_KEY)
ISOLATED_SUPABASE_URL=$api
ISOLATED_SUPABASE_ANON_KEY=$($status.ANON_KEY)
ISOLATED_SUPABASE_SERVICE_ROLE_KEY=$($status.SERVICE_ROLE_KEY)
NEXT_PUBLIC_TC_ERP_RUNTIME_PROFILE=isolated-qa
NEXT_DIST_DIR=.next-isolated
DSP_PALLET_UNIT_BOX_V1=1
NEXT_PUBLIC_DSP_PALLET_UNIT_BOX_V1=1
USE_RLS_READS=true
AUTHZ_ENFORCE=true
"@ | Set-Content -Encoding utf8 $envFile

Write-Host "TC-ERP QA isolated → http://127.0.0.1:$port | Supabase $api | DB 127.0.0.1:54332 | dist .next-isolated"

Push-Location $root
if ($env:TC_ERP_QA_CLEAN -eq '1') {
  Remove-Item -Recurse -Force (Join-Path $root '.next-isolated') -ErrorAction SilentlyContinue
}
$env:DOTENV_CONFIG_PATH = $envFile
$env:DOTENV_CONFIG_OVERRIDE = 'true'
npx next dev --webpack -p $port
$code = $LASTEXITCODE
Pop-Location
exit $code