# Falla si cualquier URL/credencial apunta a Supabase productivo.
param(
  [string]$SupabaseUrl = $env:NEXT_PUBLIC_SUPABASE_URL,
  [string]$ServiceRoleKey = $env:SUPABASE_SERVICE_ROLE_KEY,
  [string]$IsolatedApiUrl = 'http://127.0.0.1:54331'
)

$ErrorActionPreference = 'Stop'
$prodMarkers = @(
  'gpvocfptmsskgfpacadl',
  'gpvocfptmsskgfpacadl.supabase.co'
)

function Test-ProdMarker([string]$value) {
  if ([string]::IsNullOrWhiteSpace($value)) { return $false }
  $v = $value.ToLowerInvariant()
  foreach ($m in $prodMarkers) {
    if ($v.Contains($m.ToLowerInvariant())) { return $true }
  }
  if ($v -match 'https?://[^/]+\.supabase\.co' -and -not $v.Contains('127.0.0.1')) {
    if (-not $v.Contains('localhost')) { return $true }
  }
  return $false
}

if ([string]::IsNullOrWhiteSpace($SupabaseUrl)) {
  throw 'Refusing QA dev: NEXT_PUBLIC_SUPABASE_URL vacío.'
}

$normalizedUrl = $SupabaseUrl.Trim().TrimEnd('/')
$expected = $IsolatedApiUrl.Trim().TrimEnd('/')
if ($normalizedUrl -ne $expected) {
  throw "Refusing QA dev: Supabase URL debe ser $expected (got $normalizedUrl)."
}

if (Test-ProdMarker $SupabaseUrl) {
  throw 'Refusing QA dev: URL de Supabase productiva detectada.'
}
if (Test-ProdMarker $ServiceRoleKey) {
  throw 'Refusing QA dev: service role parece productiva.'
}
if (Test-ProdMarker $env:SUPABASE_URL) {
  throw 'Refusing QA dev: SUPABASE_URL productiva.'
}

Write-Host "QA isolated env OK: $normalizedUrl"