# Valida workdir tc-erp-local (54321/54322) — nunca aislado ni prod.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$config = Join-Path $root 'supabase\config.toml'
if (-not (Test-Path $config)) { throw "Missing $config" }
$text = Get-Content $config -Raw
if ($text -notmatch 'project_id\s*=\s*"tc-erp-local"') {
  throw 'Refusing: project_id must be tc-erp-local'
}
if ($text -notmatch '(?ms)\[api\][^\[]*?\r?\nport\s*=\s*54321\b') {
  throw 'Refusing: local API must be 54321'
}
if ($text -notmatch '(?ms)\[db\][^\[]*?\r?\nport\s*=\s*54322\b') {
  throw 'Refusing: local DB must be 54322'
}
if ($text -match 'tc-erp-isolated-verify') {
  throw 'Refusing: isolated project_id in local config'
}
Write-Host "Local DEV target OK: tc-erp-local @ 54321/54322"