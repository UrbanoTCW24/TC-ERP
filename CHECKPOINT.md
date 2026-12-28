# CHECKPOINT — consolidación TC-ERP

**Rama:** `release/tc-erp-consolidated-v1`  
**Worktree:** `C:\Users\Usuario01\TC-ERP-consolidated-v1`

## Historial sesión

| Commit | Bloque |
|--------|--------|
| `b9ed5501` | Auditoría Master Consolidation 001 |
| `d41d7a11` | Tarimas `cbb0eeb1` + reporting `82929853` base |
| *(pendiente)* | Recuperación G985 `db39f6d6` |

## Estado al recuperar conexión (2026-12-27)

- **HEAD conocido:** `b9ed5501` — **sin trabajo perdido** (árbol limpio).
- **Ejecutado en recuperación:**
  - Identificado **regresión G985**: consolidado había perdido `import-jobs` y librerías vs `db39f6d6`.
  - Restaurado código G985 desde `db39f6d6` (sin tocar PX obsoleto ni reporting).
  - Vitest `src/lib/sap`: **65/65 PASS**.
  - PX: migraciones **325–336** ya en árbol (`07a95cf` ⊆ `82929853`); **sin reconstrucción**.

## Siguiente tarea

1. **Commit** bloque G985 (`recover(g985): restore import-jobs stack from db39f6d6`).
2. **Recuperar archivo** `319_sap_job_finalize_etl_statement_timeout.sql` desde copia local/untracked o export read-only prod (solo archivo repo, **sin** migración prod).
3. **QA aislado:** `npm run build`, `npm run test:unit`, `npm run test:qa:px-obs-001:cert` (Docker), reporting certify (sin prod).
4. **Opcional:** cherry-pick harness QA de `TC-ERP-px-obs-001` (`px-obs-001-functional.mts` tweaks) — no reglas de negocio.
5. Actualizar dictamen final en `TC-ERP-MASTER-RELEASE-CONSOLIDATION-001.md`.

## Restricciones activas

No prod SQL · no push · no reset · no borrar worktrees · no rediseñar G985/PX.