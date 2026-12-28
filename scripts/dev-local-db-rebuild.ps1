# Reconstrucción DEV local (54322) — SOLO con confirmación explícita. Borra datos locales del contenedor tc-erp-local.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if ($env:TC_ERP_DEV_LOCAL_CONFIRM_RESET -ne '1') {
  Write-Host 'Abortado: defina TC_ERP_DEV_LOCAL_CONFIRM_RESET=1 para autorizar db reset local (sin prod).'
  Write-Host 'Alternativa sin borrar: reparar ledger y aplicar migraciones (ver DEV-LOCAL-RECOVERY-P0.md).'
  exit 2
}
Push-Location $root
& (Join-Path $PSScriptRoot 'assert-local-dev-supabase-target.ps1')
$backupDir = Join-Path $root 'artifacts\dev-local-pre-rebuild'
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$dumpHost = Join-Path $backupDir "tc-erp-local-pre-$stamp.dump"
Write-Host "Backup local -> $dumpHost"
docker exec supabase_db_tc-erp-local pg_dump -U postgres -Fc postgres -f /tmp/dev-local-pre.dump
if ($LASTEXITCODE -ne 0) { Pop-Location; exit $LASTEXITCODE }
docker cp "supabase_db_tc-erp-local:/tmp/dev-local-pre.dump" $dumpHost
if (-not (Test-Path $dumpHost)) { throw 'Backup file missing' }
Write-Host 'Reset local tc-erp-local (no seed SQL automático)...'
npx supabase db reset --local --no-seed
$resetCode = $LASTEXITCODE
if ($resetCode -ne 0) {
  Write-Host "db reset exit $resetCode — intentando supabase start (storage health)..."
  npx supabase start
  if ($LASTEXITCODE -ne 0) { Pop-Location; exit $resetCode }
}
npm run dev:setup
Pop-Location