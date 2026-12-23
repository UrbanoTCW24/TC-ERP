# Falla si Next local usaría Supabase productivo sin opt-in.
param(
  [string]$SupabaseUrl = $env:NEXT_PUBLIC_SUPABASE_URL,
  [string]$Profile = $env:NEXT_PUBLIC_TC_ERP_RUNTIME_PROFILE
)

$ErrorActionPreference = 'Stop'
if ($env:TC_ERP_ALLOW_PROD_SUPABASE_LOCAL -eq '1') {
  Write-Host 'TC_ERP_ALLOW_PROD_SUPABASE_LOCAL=1 — skip prod guard.'
  exit 0
}
if ($Profile -eq 'isolated-qa') {
  Write-Host 'isolated-qa profile — skip prod guard.'
  exit 0
}
if ([string]::IsNullOrWhiteSpace($SupabaseUrl)) {
  throw 'NEXT_PUBLIC_SUPABASE_URL vacío.'
}
$u = $SupabaseUrl.Trim().ToLowerInvariant()
if ($u.Contains('gpvocfptmsskgfpacadl') -or ($u.Contains('.supabase.co') -and -not $u.Contains('127.0.0.1'))) {
  throw 'Bloqueado: desarrollo local apuntando a Supabase cloud. Use dev:isolated o TC_ERP_ALLOW_PROD_SUPABASE_LOCAL=1.'
}
Write-Host "Local Supabase guard OK: $SupabaseUrl"