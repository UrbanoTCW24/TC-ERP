# RECOVERY 001 — Inventario forense

**Fecha:** 2026-12-28  
**Fase:** 1 completa · Fase 2 completa (ver `BACKUP-MANIFEST.md`)  
**Contención:** sin `reset`, `clean`, `force-push`, SQL prod ni deploy.

## Repositorio Git

| Campo | Valor |
|-------|--------|
| **Repositorio oficial (origin)** | https://github.com/jayurbano24/TC-ERP.git |
| **Mirror certificación (urbano)** | https://github.com/UrbanoTCW24/TC-ERP.git |
| **Git common directory** | `C:\Users\Usuario01\TC-ERP\.git` (todos los worktrees comparten objeto DB) |
| **Repos independientes** | Ninguno detectado bajo prefijo TC-ERP* (solo worktrees del mismo repo) |
| **Fetch** | `origin` + `urbano` actualizados sin checkout |

## Anclas de comparación

| Etiqueta | SHA | Notas |
|---------|-----|--------|
| **develop** | `0059431e` | RC3 `5f5849eb` + gobierno (`/api/health`, docs, CI) |
| **RC3 certificado** | `5f5849eb` | tag `tc-erp-consolidated-v1.0.0-rc3` |
| **consolidated-v1 HEAD** | `3987e5de` | RC3 + cierre documental preview (2 archivos vs RC3) |

## Worktrees (12 rutas activas)

| Directorio | Rama / HEAD | Porcelain (tracked Δ) | Untracked (excl. estándar) |
|------------|-------------|------------------------|----------------------------|
| `TC-ERP` | `develop` · `0059431e` | 6 | 4 |
| `TC-ERP-consolidated-v1` | `release/tc-erp-consolidated-v1` · `3987e5de` | 47 | 1457 |
| `TC-ERP-SAP` | `release/sap-g985-production-004` · `db39f6d6` | 59 | 4641 |
| `TC-ERP-DSP-PALLET` | `feature/dsp-pallet-001` · `b68e5d71` | 33 | 1397 |
| `TC-ERP-px-obs-001` | `feature/px-obs-001` · `5a7a0105` | 10 | 1979 |
| `TC-ERP-reporting` | `integrate/reporting-engine-v1` · `82929853` | 0 | 0 |
| `TC-ERP-cac-classify` | `release/04-workshop-qc-integration` · `152a58fd` | 32 | 4390 |
| `TC-ERP-cac-release` | `release/web-recovery-cac-taller` · `6ed57f76` | 15 | 531 |
| `TC-ERP-hotfix-workshop-qc` | `hotfix/workshop-qc-current-status` · `4a106837` | 0 | 0 |
| `TC-ERP-security-hardening` | `security/hardening-master-plan` · `871bb95d` | 22 | 995 |
| `TC-ERP-p1-rc-build` | detached · `332989c7` | 0 | — |
| `TC-ERP-recovery-unified-001` | `recovery/tc-erp-unified-001` · `0059431e` | 0 | 0 (Fase 4) |

**Total entradas `git status --porcelain` en worktrees originales:** **224** (coincide con revisión pendiente).

## Stashes (repo principal, no por worktree)

7 entradas en `TC-ERP`: reporting/DSP/CAC/hotfix/security WIP (ver `git stash list`).

## Migraciones SQL modificadas en working tree

Capturadas por worktree en backup `migrations-modified.txt`. Ningún worktree limpio debe editar migraciones ya aplicadas en prod sin GO.

## Producción (solo lectura HTTP)

`GET https://tc-erp.vercel.app/api/health` → `status: ok` sin objeto `build` (código gobierno **no** desplegado). Commit efectivo prod documentado externamente: RC3 `5f5849eb` + flags Vercel.

## Artefactos locales

- Respaldo: `C:\Users\Usuario01\TC-ERP-recovery-backups\RECOVERY-001-2026-12-28\`
- Verificación bundle: clone desde `worktrees\TC-ERP\TC-ERP.bundle` → `develop` @ `0059431e` OK