# RECOVERY 002 — Verificación integral de respaldos

**Base:** `C:\Users\Usuario01\TC-ERP-recovery-backups\RECOVERY-001-2026-12-28`

## Checklist

| Capa | Método | Estado |
|------|--------|--------|
| Commits / refs | `git bundle` × 11 worktrees + `bundle-sha256.json` | **OK** |
| Clone principal | `verify-clone/from-bundle` → `develop` @ `0059431e` | **OK** (001) |
| Clone ≠ stashes | Bundles no sustituyen stash objects | **GAP** mitigado |
| Stashes ×7 | `stashes/stash-{0..6}.patch` + meta | **OK** (002) |
| Stash 0 untracked | `git stash show --include-untracked` documentado | **OK** |
| Staged / unstaged | `patch-staged.bin` / `patch-unstaged.bin` por WT | **OK** (donde hubo Δ) |
| Restauración parche | Pendiente automatizar en temp por WT | **PARCIAL** |
| Archivos nuevos funcionales | Untracked masivos **no** copiados; solo conteo + porcelain | **PARCIAL** |
| Binarios | Bundles git; patches texto | **OK** |
| Migraciones SQL Δ | `migrations-modified.txt` por WT | **OK** |
| Secretos | Excluidos de bundles/patches | **OK** |

## Prueba de restauración recomendada (manual)

```powershell
$tmp = "C:\Users\Usuario01\TC-ERP-recovery-backups\RECOVERY-001-2026-12-28\restore-test"
git clone .\worktrees\TC-ERP-SAP\TC-ERP-SAP.bundle $tmp\sap-clone
cd $tmp\sap-clone
git checkout db39f6d6
# Aplicar patch-unstaged si existe y comparar hash de un archivo clave
```

## Dictamen Fase 2

**Recuperación de refs y parches:** suficiente para continuar recuperación selectiva.  
**Recuperación completa de working trees sucios (untracked SAP/DSP):** requiere exportación adicional por módulo o copia selectiva fuera de este backup — **no** bloquea unified @ RC3+gobierno.