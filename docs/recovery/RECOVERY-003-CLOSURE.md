# RECOVERY 003 — Cierre de diferencias

**Candidato funcional:** `recovery/tc-erp-unified-001` @ `0f2d2fbe` (= RC3 `5f5849eb` + gobierno + docs recovery).  
**Regla:** ningún cambio de código desde worktrees WIP/stash; RC3 certificado es SSOT funcional.

## PARTIALLY_INTEGRATED (12) — resolución

| Worktree | Ruta | Resolución |
|----------|------|------------|
| TC-ERP-DSP-PALLET | despacho/page, tarimas/[id], APIs pallets, PalletScanField, requireApiUser | **EXCLUIDO** — WIP local **distinto** a unified; RC3/unified conservan tarimas certificadas. No aplicar stash@{2}. |
| TC-ERP-cac-release | src/app/page.tsx | **EXCLUIDO** — delta puntual de release antigua; RC3 incluye CAC. |
| TC-ERP-security-hardening | taller/page, catalogs/workshop API | **EXCLUIDO** — hardening ya en RC3 (`c836a885`, roles operativos); WT es rama paralela. |

## UNKNOWN (38) — resolución

| Grupo | Ejemplos | Clasificación final |
|-------|----------|---------------------|
| Copias locales obsoletas | `web/`, `dotnet/`, `tc-erp-release-login/` | **EXCLUIDO** — no son módulos del monorepo; `web/` es instalación anidada duplicada (.next, node_modules). No integrar. |
| Recovery tooling | `scripts/recovery/` (cuando untracked) | **INTEGRADO** en develop/`4421b71d` |
| Builds / Supabase temp | `.next-isolated*`, `.supabase-isolated*`, `supabase/.temp` | **GENERATED_ARTIFACT** — no versionar |
| tsconfig.json Δ en WTs | cac, DSP, consolidated | **EXCLUIDO** — ajustes locales de worktree |
| Scripts aislado QA | provision-isolated-qa-* en cac-classify | **TEST_ONLY** — mantener en WT si se usa Docker; unified usa scripts repo RC3 |
| SAP WT | dev-isolated.ps1, migración 338 untracked en SAP | **ALREADY_INTEGRATED** — `338` en repo RC3; script duplicado en WT |

## stash@{2} (dsp-wip)

**Decisión:** **no recuperar** ningún archivo. Diff archivo a archivo vs `0f2d2fbe` confirma mezcla reporting+tarimas+recepción (mismo perfil que `544c2560`). Evidencia en `STASH-AUDIT.md` y backup `stashes/stash-2.patch`.

## Commits históricos

| Commit | Decisión |
|--------|----------|
| `544c2560` | **EXCLUIDO** |
| Rama `integrate/dsp-pallet-v1` | **EXCLUIDO** |
| SAP `db39f6d6` (docs only delta) | **EXCLUIDO** del runtime |

## Módulos preservados en candidato

Todos los listados en objetivo §2 están en RC3 @ base unified (matriz master-release 20/20, reporting `e57c8c58` ancestro, PX 347/348, DSP tarimas, G985, gobierno health).