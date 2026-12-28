# Wrapper Windows (opcional): delega en scripts/dev.mts (mismo comportamiento que npm run dev).
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Push-Location $root
npx --yes tsx (Join-Path $PSScriptRoot 'dev.mts')
$code = $LASTEXITCODE
Pop-Location
exit $code