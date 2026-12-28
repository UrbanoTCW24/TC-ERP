# CHECKPOINT — consolidación TC-ERP

**Rama:** `release/tc-erp-consolidated-v1`  
**Worktree:** `C:\Users\Usuario01\TC-ERP-consolidated-v1`

## Historial sesión

| Commit | Bloque |
|--------|--------|
| `b9ed5501` | Auditoría Master Consolidation 001 |
| `d41d7a11` | Tarimas `cbb0eeb1` + reporting `82929853` base |
| `5e8869a7` | Recuperación G985 `db39f6d6` (import-jobs + UI + 338) |
| `d19a37c0` | Matriz recuperación + este CHECKPOINT |

## Estado al recuperar conexión (2026-12-27)

- **HEAD conocido:** `b9ed5501` — **sin trabajo perdido** (árbol limpio).
- **Ejecutado en recuperación:**
  - Identificado **regresión G985**: consolidado había perdido `import-jobs` y librerías vs `db39f6d6`.
  - Restaurado código G985 desde `db39f6d6` (sin tocar PX obsoleto ni reporting).
  - Vitest `src/lib/sap`: **65/65 PASS**.
  - PX: migraciones **325–336** ya en árbol (`07a95cf` ⊆ `82929853`); **sin reconstrucción**.

## HEAD actual

`d19a37c0`

## Siguiente tarea

1. **Recuperar archivo** `319_sap_job_finalize_etl_statement_timeout.sql` en repo (prod ya tiene `20261224042105`; función con `SET statement_timeout TO '300s'` verificada read-only). Buscar copia untracked/historial; **no** aplicar SQL a prod.
2. **QA aislado:** `npm run build`, `npm run test:unit` completo, `npm run test:qa:px-obs-001:cert`, reporting certify (`REPORTING_CERT_PROD` unset).
3. **Opcional:** harness QA `px-obs-001-functional.mts` desde worktree PX (solo test, no reglas).
4. Cerrar dictamen en `TC-ERP-MASTER-RELEASE-CONSOLIDATION-001.md` cuando QA aislado complete.

## Restricciones activas

No prod SQL · no push · no reset · no borrar worktrees · no rediseñar G985/PX.