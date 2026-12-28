# RECOVERY 001 — Manifiesto de respaldo

**Base:** `C:\Users\Usuario01\TC-ERP-recovery-backups\RECOVERY-001-2026-12-28\`  
**Fuera de worktrees:** sí (requisito Fase 2)

## Contenido por worktree

Bajo `worktrees\<nombre>\`:

| Artefacto | Descripción |
|-----------|-------------|
| `<nombre>.bundle` | `git bundle create --all` (refs + commits) |
| `HEAD.txt` / `branch.txt` / `upstream.txt` | Identidad |
| `status-sb.txt` | Estado corto |
| `stash-list.txt` | Stashes visibles desde ese cwd |
| `diff-*-stat.txt` | Resumen staged/unstaged |
| `patch-staged.bin` / `patch-unstaged.bin` | Parches binarios (si había Δ) |
| `divergence.txt` | Distancia vs `0059431e`, `3987e5de`, `5f5849eb` |
| `untracked-count.txt` | Conteo (no copia masiva de untracked) |
| `bundle-log.txt` | Log creación bundle |

## Exclusiones (no respaldadas como código)

- `.env`, `.env.local`, `.env.*.local`
- `.local/**` credenciales (AUTH02, QA login, etc.)
- Secretos en Vercel/Supabase
- Copia masiva de `node_modules/`, `.next/` (regenerables)

**Untracked masivos** (p. ej. artefactos QA en SAP/DSP): contados; recuperación vía bundle git + parches donde aplica.

## SHA-256 (bundles)

Archivo completo: `..\..\TC-ERP-recovery-backups\RECOVERY-001-2026-12-28\bundle-sha256.json`

Ejemplo:

- `TC-ERP.bundle` → `B2E3245A0ADDFA78301306F6F5C43D5B3B47B381D6E03A7198A6A36B30E10196` (~488 MB)

## Restauración verificada

```
git clone …\worktrees\TC-ERP\TC-ERP.bundle verify-clone\from-bundle
git rev-parse develop  → 0059431e1e6a10762f4abc4ff25065e692878b1d
```

Script reproducible: `run-backup.ps1` en la misma carpeta de respaldo.