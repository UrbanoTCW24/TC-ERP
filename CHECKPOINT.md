# CHECKPOINT — TC-ERP

**Programa:** RECOVERY **003** FINAL CONSOLIDATION — **cerrado**  
**Dictamen:** `TC_ERP_RECOVERY_PARTIAL` → candidato **`TC_ERP_UNIFIED_READY_FOR_REVIEW`** tras Playwright QA auth (única brecha)

## Versión maestra

| | |
|---|---|
| **Carpeta habitual** | `C:\Users\Usuario01\TC-ERP` · rama **`develop`** @ `4a868d62` |
| **Rama recuperación** | `recovery/tc-erp-unified-001` (alineada a develop) |
| **Tag** | `tc-erp-recovery-unified-003` |
| **RC3 base** | `5f5849eb` |
| **PR oficial** | pendiente push `jayurbano24/TC-ERP` |

## Cierre 003

- 12 PARTIALLY + 38 UNKNOWN → `docs/recovery/RECOVERY-003-CLOSURE.md`
- stash@{2} / `544c2560` / integrate → **no integrados**
- `web/`, `dotnet/` → `.gitignore` (exclusión documentada)

## Validación real

| | |
|---|---|
| Build unified | PASS |
| Vitest 788 | PASS |
| `/api/health` localhost | PASS — `artifacts/recovery-003/health.json` |
| Playwright QA auth | **BLOQUEADO** — falta `.local/dev-login.credentials` |
| Preview Vercel | preparado — `PREVIEW-PUBLISH.md` |

## Dev local

`TC_ERP_ALLOW_PROD_SUPABASE_LOCAL=1` en `.env.local` (perfil prod-ref).  
`npm run dev`: Node 24 requiere `npx next dev --webpack` si falla `dev.mts` (ESM); preferir fix en sesión posterior.

## Restricciones

No RECOVERY 004 · no SQL prod · no deploy prod

## Referencias

`RECOVERY-003-CLOSURE.md` · `VALIDATION.md` · `AGENTS.md`