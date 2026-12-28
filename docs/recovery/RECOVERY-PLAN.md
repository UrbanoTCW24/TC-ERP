# RECOVERY 001 — Plan de consolidación

## Estado por fase

| Fase | Estado | Evidencia |
|------|--------|-----------|
| 0 Contención | **OK** | Sin comandos destructivos en esta sesión |
| 1 Inventario | **OK** | `INVENTORY.md`, fetch remotes |
| 2 Respaldo | **OK** | `BACKUP-MANIFEST.md`, bundles + verify clone |
| 3 Comparación | **OK** (parcial archivo) | `FUNCTIONAL-MATRIX.md` — falta diff línea a línea por módulo |
| 4 Worktree aislado | **OK** | `C:\Users\Usuario01\TC-ERP-recovery-unified-001` · `recovery/tc-erp-unified-001` @ `0059431e` |
| 5 Certificación | **PARCIAL** | unified: tsc, 788 unit, build, migrations check PASS; Playwright/smoke **pendiente** |
| 6 Documentación | **EN CURSO** | Este árbol `docs/recovery/*` + `CHECKPOINT.md` |

## Orden recomendado (post-respaldo)

1. **Congelar** worktrees legados (solo lectura); desarrollo en `develop` o `recovery/*`.
2. **Restaurar** `TC-ERP` `package.json` lock desde `0059431e` si no se necesita `rimraf` local.
3. **Triage** 224 porcelain: por worktree, clasificar en matriz (script futuro `scripts/recovery/classify-porcelain.mts`).
4. **Integración selectiva** solo sobre `recovery/tc-erp-unified-001`:
   - Candidatos: docs/evidencia única de SAP WT **sin** tocar `src/lib/sap` ya en RC3.
   - Excluir: copiar `web/`, `dotnet/`, untracked masivos de QA.
5. **Merge a `develop`** cuando unified = develop + parches aprobados (PR a `jayurbano24`).
6. **Certificación completa** (aislado 54331 + Playwright + AUTH02 prod read-only).
7. **Deploy** solo con GO explícito (fuera RECOVERY 001).

## Rama temporal

- `recovery/tc-erp-unified-001` — no sustituye `develop` hasta dictamen `TC_ERP_UNIFIED_READY`.