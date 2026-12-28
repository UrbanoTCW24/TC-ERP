# Provisiona usuario QA para login en Supabase aislado (54331). No imprime contraseña.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$workdir = Join-Path $root '.supabase-isolated-work'

& (Join-Path $PSScriptRoot 'assert-isolated-supabase-target.ps1') -Workdir (Join-Path $root 'supabase\isolated')

$prevEap = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
$statusRaw = (cmd /c "npx supabase status --workdir `"$workdir`" -o json" 2>&1 | Out-String)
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
$env:ISOLATED_SUPABASE_SERVICE_ROLE_KEY = $status.SERVICE_ROLE_KEY
$env:ISOLATED_SUPABASE_ANON_KEY = $status.ANON_KEY
$env:ISOLATED_DATABASE_URL = $status.DB_URL

$mts = Join-Path $PSScriptRoot 'provision-isolated-qa-login.mts'
cmd /c "npx --yes tsx `"$mts`""
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }