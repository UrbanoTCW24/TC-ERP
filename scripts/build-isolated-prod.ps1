# Build producción local contra Supabase aislado (sin insightface, dist separado).
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$workdir = Join-Path $root '.supabase-isolated-work'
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

$env:NEXT_PUBLIC_SUPABASE_URL = $api
$env:NEXT_PUBLIC_SUPABASE_ANON_KEY = $status.ANON_KEY
$env:SUPABASE_SERVICE_ROLE_KEY = $status.SERVICE_ROLE_KEY
$env:ISOLATED_SUPABASE_URL = $api
$env:ISOLATED_SUPABASE_ANON_KEY = $status.ANON_KEY
$env:ISOLATED_SUPABASE_SERVICE_ROLE_KEY = $status.SERVICE_ROLE_KEY
$env:SUPABASE_JWT_SECRET = $status.JWT_SECRET
$env:ISOLATED_SUPABASE_JWT_SECRET = $status.JWT_SECRET
$env:ISOLATED_DATABASE_URL = 'postgresql://postgres:postgres@127.0.0.1:54332/postgres'
$env:NEXT_PUBLIC_TC_ERP_RUNTIME_PROFILE = 'isolated-qa'
$env:NEXT_DIST_DIR = $dist
$env:DSP_PALLET_UNIT_BOX_V1 = '1'
$env:NEXT_PUBLIC_DSP_PALLET_UNIT_BOX_V1 = '1'
$env:USE_RLS_READS = 'true'
$env:AUTHZ_ENFORCE = 'true'
$env:USE_CENTRAL_REPORTING = 'true'
$env:NEXT_PUBLIC_USE_CENTRAL_REPORTING = 'true'
$env:SAP_G985_IMPORT_V1 = 'true'
$env:NEXT_PUBLIC_SAP_G985_IMPORT_V1 = 'true'

& (Join-Path $PSScriptRoot 'assert-qa-isolated-env.ps1')

Write-Host "next build isolated → dist $dist | NEXT_PUBLIC_DSP_PALLET=$env:NEXT_PUBLIC_DSP_PALLET_UNIT_BOX_V1"

Push-Location $root
npx next build --webpack
$code = $LASTEXITCODE
Pop-Location
exit $code