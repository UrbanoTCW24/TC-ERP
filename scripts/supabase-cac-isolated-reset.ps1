# Reset SOLO tc-erp-isolated-cac (54432). No toca verify 54332 ni local 54322.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$isoRoot = Join-Path $root 'supabase\isolated-cac'
$versionedConfig = Join-Path $isoRoot 'config.toml'
$workdir = Join-Path $root '.supabase-isolated-cac-work'
$supa = Join-Path $workdir 'supabase'
$migrations = Join-Path $supa 'migrations'
$srcMigrations = Join-Path $root 'supabase\migrations'

if (-not (Test-Path $versionedConfig)) {
  throw "Missing CAC isolated config: $versionedConfig"
}

& (Join-Path $PSScriptRoot 'assert-isolated-cac-supabase-target.ps1') -Workdir $isoRoot

if (-not (Test-Path $workdir)) { New-Item -ItemType Directory -Path $workdir -Force | Out-Null }
if (-not (Test-Path $supa)) { New-Item -ItemType Directory -Path $supa -Force | Out-Null }

Copy-Item -Path $versionedConfig -Destination (Join-Path $supa 'config.toml') -Force

if (-not (Test-Path $migrations)) {
  cmd /c "mklink /J `"$migrations`" `"$srcMigrations`""
}

Push-Location $root
node scripts/verify-migration-filenames.mjs
if ($LASTEXITCODE -ne 0) { Pop-Location; exit $LASTEXITCODE }
node scripts/verify-bootstrap-reproducibility.mjs
if ($LASTEXITCODE -ne 0) { Pop-Location; exit $LASTEXITCODE }

& (Join-Path $PSScriptRoot 'assert-isolated-cac-supabase-target.ps1') -Workdir (Join-Path $workdir 'supabase')

$forbidden = @(
  '308_sh01_lab_tools_bootstrap_and_rls.sql',
  '309_sh01_p0_revoke_anon_critical_rpcs.sql',
  '310_sh01_p0_bodega_tx_revoke_anon.sql',
  '311_sh01_lab_station_device_auth.sql'
)
foreach ($f in $forbidden) {
  if (Test-Path (Join-Path $srcMigrations $f)) {
    throw "CAC stack must not include Hardening migration file: $f"
  }
}

$prevEap = $ErrorActionPreference
$ErrorActionPreference = 'Continue'

npx supabase stop --workdir $workdir --no-backup 2>&1 | Out-Null
npx supabase start --workdir $workdir 2>&1 | Out-Null
if ($LASTEXITCODE -ne 0) { $ErrorActionPreference = $prevEap; Pop-Location; exit $LASTEXITCODE }

$resetOut = Join-Path $root '.tmp-cac-isolated-db-reset.log'
npx supabase db reset --workdir $workdir --local --no-seed 2>&1 | Tee-Object -FilePath $resetOut
$code = $LASTEXITCODE
$ErrorActionPreference = $prevEap
if ($code -eq 0 -and (Test-Path $resetOut)) {
  $skip = Select-String -Path $resetOut -Pattern 'Skipping migration .+\.sql\.\.\.'
  if ($skip) {
    Write-Error "Unexpected skipped migrations:`n$($skip | ForEach-Object { $_.Line })"
    $code = 1
  }
  $has312 = Select-String -Path $resetOut -Pattern '312_cac_classify_structured_total_rejection'
  if (-not $has312) {
    Write-Warning 'Reset log did not mention 312_cac migration; verify ledger manually.'
  }
}
Pop-Location
exit $code