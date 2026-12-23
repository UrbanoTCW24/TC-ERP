# Valida workdir del stack CAC aislado (54431/54432). No acepta verify ni local.
param(
  [Parameter(Mandatory = $true)]
  [string]$Workdir
)

$ErrorActionPreference = 'Stop'
$configPath = Join-Path $Workdir 'config.toml'
if (-not (Test-Path $configPath)) {
  throw "Missing config.toml in workdir: $Workdir"
}

$text = Get-Content $configPath -Raw
if ($text -notmatch 'project_id\s*=\s*"tc-erp-isolated-cac"') {
  throw "Refusing: project_id must be tc-erp-isolated-cac (got other config in $Workdir)"
}
if ($text -match 'project_id\s*=\s*"tc-erp-isolated-verify"') {
  throw 'Refusing: project_id is tc-erp-isolated-verify (use Hardening worktree).'
}
if ($text -match 'project_id\s*=\s*"tc-erp-local"') {
  throw 'Refusing: project_id is tc-erp-local.'
}
if ($text -match '(?ms)\[db\][^\[]*?\r?\nport\s*=\s*54322\b') {
  throw 'Refusing: [db] port must not be 54322.'
}
if ($text -notmatch '(?ms)\[db\][^\[]*?\r?\nport\s*=\s*54432\b') {
  throw 'Refusing: CAC isolated [db] port must be 54432.'
}
if ($text -notmatch '(?ms)\[api\][^\[]*?\r?\nport\s*=\s*54431\b') {
  throw 'Refusing: CAC isolated [api] port must be 54431.'
}
if ($text -notmatch '(?ms)\[studio\][^\[]*?\r?\nport\s*=\s*54433\b') {
  throw 'Refusing: CAC isolated [studio] port must be 54433.'
}
if ($text -notmatch '(?ms)\[inbucket\][^\[]*?\r?\nport\s*=\s*54434\b') {
  throw 'Refusing: CAC isolated [inbucket] port must be 54434.'
}
if ($text -notmatch '(?ms)shadow_port\s*=\s*54430\b') {
  throw 'Refusing: CAC isolated shadow_port must be 54430.'
}

Write-Host "CAC isolated target OK: $Workdir (tc-erp-isolated-cac / 54432)"