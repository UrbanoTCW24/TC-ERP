# CHECKPOINT — TC-ERP

**Programa activo:** RECOVERY AND CONSOLIDATION **002**  
**Dictamen:** `TC_ERP_RECOVERY_PARTIAL` (no `TC_ERP_UNIFIED_READY_FOR_REVIEW`)

## Commits (002)

| SHA | Descripción |
|-----|-------------|
| `30c340e2` | docs recovery 001 baseline |
| `4421b71d` | porcelain classifier + JSON/MD |
| `de1e87ce` | stash audit, SAP G985, UI matrix |

## Anclas

| Rol | SHA |
|-----|-----|
| develop | `de1e87ce` |
| unified | `0f2d2fbe` (`recovery/tc-erp-unified-001`) |
| RC3 | `5f5849eb` |
| consolidated-v1 | `3987e5de` |

## Fases 002

| Fase | Estado |
|------|--------|
| 1 Versionar docs | **OK** `30c340e2` → unified `7128fcdc` |
| 2 Respaldos | **OK** + stashes export + `BACKUP-VERIFICATION.md` |
| 3 Clasificación | **OK** 224 baseline · 225 actual · `classify-worktrees.mts` |
| 4 Stashes | **OK** `STASH-AUDIT.md` (7/7) |
| 5 Reconciliación | **PARCIAL** — sin commits código; no 544c2560 |
| 6 SAP G985 | **OK** análisis — núcleo idéntico RC3; E2E aislado pendiente |
| 7 UI paridad | **BLOQUEADO** — `UI-PARITY-MATRIX.md` |
| 8 Certificación | **PARCIAL** — unified: migrations + 788 unit PASS (002); build no re-run |
| 9 Continuidad | Este archivo |

## Restricciones

No push · no deploy · no SQL prod · no stash pop/drop · no eliminar worktrees

## Referencias

`docs/recovery/RECOVERY-PLAN.md` · `PORCELAIN-CLASSIFICATION.md` · `AGENTS.md`