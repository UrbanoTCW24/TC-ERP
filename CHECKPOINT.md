# CHECKPOINT — TC-ERP

**Programa activo:** RECOVERY **003** FINAL CONSOLIDATION (cerrado)  
**Rama maestra recuperación:** `recovery/tc-erp-unified-001`  
**Desarrollo habitual:** `develop` (post-merge 003)  
**Dictamen:** ver § cierre — candidato RC3+gobierno sin WIP worktrees

## Anclas

| Rol | SHA (post-003) |
|-----|----------------|
| RC3 certificado | `5f5849eb` |
| Unified candidato | `recovery/tc-erp-unified-001` (+ closure doc) |
| develop | merge commit 003 (ver `git log -1`) |

## RECOVERY 003 — cierre diferencias

| Ítem | Estado |
|------|--------|
| 12 PARTIALLY_INTEGRATED | **Cerrado** — EXCLUIDO (RC3/unified SSOT) · `RECOVERY-003-CLOSURE.md` |
| 38 UNKNOWN | **Cerrado** — artefactos / `web/` / `dotnet/` excluidos |
| stash@{2} | **No aplicado** |
| Código funcional vs RC3 | **Sin delta** en candidato |

## Validación (003)

| Gate | Estado |
|------|--------|
| tsc / vitest 788 / build / migraciones | unified PASS (002–003) |
| `npm run dev` + `/api/health` | ejecutar en unified · evidencia `artifacts/recovery-003/` |
| Playwright QA autenticado | requiere `.local/dev-login.credentials` |
| Preview Vercel | preparado tras push; sin prod deploy |

## Restricciones

No SQL prod · no deploy prod · no RECOVERY 004

## Referencias

`docs/recovery/RECOVERY-003-CLOSURE.md` · `VALIDATION.md` · `AGENTS.md`