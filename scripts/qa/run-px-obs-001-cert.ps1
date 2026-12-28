# Compatibilidad Windows: delega en px-obs-001-cert.mts
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
Push-Location $root
npx --yes tsx (Join-Path $PSScriptRoot 'px-obs-001-cert.mts')
$code = $LASTEXITCODE
Pop-Location
exit $code