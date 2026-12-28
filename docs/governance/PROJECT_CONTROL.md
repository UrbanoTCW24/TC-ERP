# TC-ERP — Control del proyecto

## Fuente única de verdad (código certificado)

| Rol | Ubicación | Commit / tag |
|-----|-----------|----------------|
| **Candidato producción RC3** | `C:\Users\Usuario01\TC-ERP-consolidated-v1` · rama `release/tc-erp-consolidated-v1` | `5f5849eb` · tag `tc-erp-consolidated-v1.0.0-rc3` |
| **Desarrollo diario (objetivo)** | `C:\Users\Usuario01\TC-ERP` · rama `develop` (crear desde RC3) | Debe converger a RC3+ |
| **Estado actual dev (dic-2025)** | `TC-ERP` · `integrate/dsp-pallet-v1` @ `8aff1ca1` | **Divergente** — no es árbol de prod |

## Repositorios GitHub

| Remote | URL | Uso |
|--------|-----|-----|
| `origin` | `jayurbano24/TC-ERP` | **Oficial** — permisos producción / cuenta negocio |
| `urbano` | `UrbanoTCW24/TC-ERP` | Mirror certificación + RC tags hasta merge cross-repo |

**Vercel:** `synergycores/tc-erp` → https://tc-erp.vercel.app (prod).  
**Vercel QA:** `synergycores/tc-erp-qa` → Preview.

No mantener dos historias independientes: integrar `release/tc-erp-consolidated-v1` → `main` en `jayurbano24` vía PR único.

## Entornos

Ver `ENVIRONMENT_MATRIX.md`.

## Flujo (diagrama operativo)

1. Repositorio oficial → 2. localhost → 3. GitHub Actions + Vercel QA → 4. Aprobación versión → 5. Producción (tag + rollback).

## Reglas no negociables

- Sin `reset --hard`, `git clean`, force push ni borrar worktrees sin autorización.
- Sin SQL destructivo en prod sin ventana + respaldo.
- Sin deploy prod desde rama distinta al commit certificado.
- Sin repetir certificaciones masivas si commit, deps y env son equivalentes (ver evidencia en `artifacts/`).

## Documentos enlazados

- `MODULE_REGISTRY.md` · `MIGRATION_REGISTRY.md` · `ENVIRONMENT_MATRIX.md`
- `RELEASE_MANAGEMENT.md` · `DEVELOPMENT_WORKFLOW.md` · `CURRENT_STATUS.md`
- `CHECKPOINT.md` (raíz) · `CHANGELOG.md`