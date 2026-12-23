# Usuario fijo para QA visual panel TC-LAB (solo aislado).
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$workdir = Join-Path $root '.supabase-isolated-work'
$email = 'lab-gate-visual-admin@isolated.test'
$password = 'LabGate-Visual-QA-2026!'

& (Join-Path $PSScriptRoot 'assert-isolated-supabase-target.ps1') -Workdir (Join-Path $root 'supabase\isolated')

$statusRaw = (npx supabase status --workdir $workdir -o json 2>&1 | Out-String)
$jsonStart = $statusRaw.IndexOf('{')
$jsonEnd = $statusRaw.LastIndexOf('}')
$status = ($statusRaw.Substring($jsonStart, $jsonEnd - $jsonStart + 1) | ConvertFrom-Json)

$env:ISOLATED_SUPABASE_URL = $status.API_URL.Trim().TrimEnd('/')
$env:ISOLATED_SUPABASE_SERVICE_ROLE_KEY = $status.SERVICE_ROLE_KEY

npx --yes tsx (Join-Path $PSScriptRoot 'seed-lab-gate-visual-admin.mts')

Write-Host "Login: $email / $password"