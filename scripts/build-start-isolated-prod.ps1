# Build + start producción local contra Supabase aislado (puerto 3002, dist .next-isolated-prod).
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$workdir = Join-Path $root '.supabase-isolated-work'
$port = if ($env:TC_ERP_QA_BUILD_PORT) { $env:TC_ERP_QA_BUILD_PORT } else { '3002' }
$dist = '.next-isolated-prod'

& (Join-Path $PSScriptRoot 'assert-isolated-supabase-target.ps1') -Workdir (Join-Path $root 'supabase\isolated')

$prevEap = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
$statusRaw = (npx supabase status --workdir $workdir -o json 2>&1 | Out-String)
$ErrorActionPreference = $prevEap
$jsonStart = $statusRaw.IndexOf('{')
$jsonEnd = $statusRaw.LastIndexOf('}')
if ($jsonStart -lt 0 -or $jsonEnd -le $jsonStart) {
  throw 'Isolated Supabase not running.'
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
$env:SUPABASE_JWT_SECRET = $status.JWT_SECRET
$env:ISOLATED_SUPABASE_JWT_SECRET = $status.JWT_SECRET
$env:DSP_PALLET_SCAN_TIMING = '1'
$env:NEXT_PUBLIC_TC_ERP_RUNTIME_PROFILE = 'isolated-qa'
$env:NEXT_DIST_DIR = $dist
$env:DSP_PALLET_UNIT_BOX_V1 = '1'
$env:NEXT_PUBLIC_DSP_PALLET_UNIT_BOX_V1 = '1'
$env:USE_RLS_READS = 'true'
$env:AUTHZ_ENFORCE = 'true'
Remove-Item Env:NEXT_PUBLIC_SUPABASE_PROJECT_REF -ErrorAction SilentlyContinue

$envFile = Join-Path $root '.env.isolated.build'
@"
NEXT_PUBLIC_SUPABASE_URL=$api
NEXT_PUBLIC_SUPABASE_ANON_KEY=$($status.ANON_KEY)
SUPABASE_SERVICE_ROLE_KEY=$($status.SERVICE_ROLE_KEY)
ISOLATED_SUPABASE_URL=$api
ISOLATED_SUPABASE_ANON_KEY=$($status.ANON_KEY)
ISOLATED_SUPABASE_SERVICE_ROLE_KEY=$($status.SERVICE_ROLE_KEY)
SUPABASE_JWT_SECRET=$($status.JWT_SECRET)
ISOLATED_SUPABASE_JWT_SECRET=$($status.JWT_SECRET)
DSP_PALLET_SCAN_TIMING=1
NEXT_PUBLIC_TC_ERP_RUNTIME_PROFILE=isolated-qa
NEXT_DIST_DIR=$dist
DSP_PALLET_UNIT_BOX_V1=1
NEXT_PUBLIC_DSP_PALLET_UNIT_BOX_V1=1
USE_RLS_READS=true
AUTHZ_ENFORCE=true
"@ | Set-Content -Encoding utf8 $envFile

Write-Host "Isolated BUILD → dist $dist | start :$port | Supabase $api"

Push-Location $root
if ($env:TC_ERP_BUILD_CLEAN -eq '1') {
  Remove-Item -Recurse -Force (Join-Path $root $dist) -ErrorAction SilentlyContinue
}
# Sin download:insightface; build QA pallet (flags ya en proceso).
npx next build --webpack
if ($LASTEXITCODE -ne 0) { Pop-Location; exit $LASTEXITCODE }
npx next start -p $port
$code = $LASTEXITCODE
Pop-Location
exit $code