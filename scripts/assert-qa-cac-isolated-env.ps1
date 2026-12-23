# QA Next CAC: solo Supabase tc-erp-isolated-cac (54431).
param(
  [string]$SupabaseUrl = $env:NEXT_PUBLIC_SUPABASE_URL,
  [string]$ServiceRoleKey = $env:SUPABASE_SERVICE_ROLE_KEY,
  [string]$IsolatedApiUrl = 'http://127.0.0.1:54431',
  [string]$ExpectedNextPort = '3002'
)

$ErrorActionPreference = 'Stop'
& (Join-Path $PSScriptRoot 'assert-qa-isolated-env.ps1') -SupabaseUrl $SupabaseUrl -ServiceRoleKey $ServiceRoleKey -IsolatedApiUrl $IsolatedApiUrl

$base = if ($env:LAB_GATE_E2E_BASE_URL) { $env:LAB_GATE_E2E_BASE_URL.Trim().TrimEnd('/') } else { '' }
if ([string]::IsNullOrWhiteSpace($base)) {
  $base = "http://127.0.0.1:$ExpectedNextPort"
}
if ($base -notmatch ":$ExpectedNextPort`$") {
  throw "Refusing CAC QA dev: Next base must be :$ExpectedNextPort (got $base)"
}
if ($env:NEXT_PUBLIC_TC_ERP_RUNTIME_PROFILE -ne 'isolated-cac-qa') {
  throw 'Refusing CAC QA dev: NEXT_PUBLIC_TC_ERP_RUNTIME_PROFILE must be isolated-cac-qa'
}

Write-Host "QA CAC isolated env OK: Next $base | Supabase $IsolatedApiUrl"