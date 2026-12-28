# CHECKPOINT — TC-ERP

**Programa activo:** `RECOVERY AND CONSOLIDATION 001`  
**Dictamen master previo:** `TC_ERP_MASTER_DEVELOP_SYNCHRONIZED` (develop @ `0059431e`)  
**Dictamen unificado:** **NO** `TC_ERP_UNIFIED_READY` (224 porcelain · cert parcial)

## Fases RECOVERY 001 (2026-12-28)

| Fase | Estado |
|------|--------|
| 0 Contención | OK |
| 1 Inventario forense | OK — `docs/recovery/INVENTORY.md` |
| 2 Respaldo local | OK — `C:\Users\Usuario01\TC-ERP-recovery-backups\RECOVERY-001-2026-12-28\` |
| 3 Comparación funcional | OK (matriz) — `docs/recovery/FUNCTIONAL-MATRIX.md` |
| 4 Worktree aislado | OK — `TC-ERP-recovery-unified-001` · `recovery/tc-erp-unified-001` |
| 5 Certificación | **PARCIAL** — `docs/recovery/VALIDATION.md` |
| 6 Documentación | OK — `docs/recovery/*.md` |

## Anclas

| Rol | SHA |
|-----|-----|
| develop / unified | `0059431e` |
| RC3 certificado | `5f5849eb` |
| consolidated-v1 | `3987e5de` |

## Desarrollo habitual

- **Rama:** `develop` en `C:\Users\Usuario01\TC-ERP`
- **Gates limpios:** usar `TC-ERP-recovery-unified-001` (`npm install` + tsc/unit/build/migrations)

## Siguiente paso

1. Triage de **224** entradas porcelain (por worktree).
2. Integración selectiva solo en `recovery/tc-erp-unified-001` (sin copiar directorios).
3. Playwright + smoke con credenciales cuando existan.

## Restricciones

No SQL prod · no deploy · no reset/clean/force-push · no eliminar worktrees originales

## Referencias

`docs/recovery/RECOVERY-PLAN.md` · `docs/governance/PROJECT_CONTROL.md` · `AGENTS.md`