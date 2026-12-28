# RECOVERY 001 — Matriz funcional

Leyenda de integración: **develop** = `0059431e` · **prod código** = RC3 `5f5849eb` (health sin `build` en Vercel).

| Área | Ubicación original | Rama / commit | Δ local (porcelain) | En develop | En prod (RC3) | Clasificación | Pruebas | Riesgo |
|------|-------------------|---------------|---------------------|------------|---------------|---------------|---------|--------|
| **Gobierno + health** | `TC-ERP` | `develop` · `0059431e` | 6 (package*.json WIP) | sí | no (deploy) | **ALREADY_INTEGRATED** (develop) | gates unified PASS | bajo |
| **SAP G985 ETL/TUS/confirm** | `TC-ERP-SAP` | `db39f6d6` | 59 / 4641 untracked | sí (RC3 lineage) | sí | **PARTIALLY_INTEGRATED** — SAP WT = docs/evidencia + divergencia 17↔17 vs RC3 | 788 unit unified | medio (no re-merge rama SAP entera) |
| **SAP obsoleto catalog parse** | `bb2d0566` (solo en WT SAP) | — | — | RC3 **tiene** parse en `5f5849eb` | sí | **ALREADY_INTEGRATED** en RC3 (SAP WT **sin** esos archivos vs RC3) | RC3 matrix | bajo si no cherry-pick SAP WT |
| **DSP tarimas** | `TC-ERP-DSP-PALLET` | `b68e5d71` | 33 / 1397 | sí (RC3) | sí | **ALREADY_INTEGRATED** — WT 1↔1 vs RC3 | master-release T09–T15 histórico | **REGRESSION_RISK** si se aplica `544c2560`/integrate (mezcla reporting) |
| **Motor reportes (9)** | `TC-ERP-reporting` | `82929853` | 0 | sí (ancestro RC3) | sí | **ALREADY_INTEGRATED** | 9/9 QA aislado (artefactos consolidated) | bajo |
| **PX obsoleto + G985** | `TC-ERP-px-obs-001` | `5a7a0105` | 10 / 1979 | sí (347/348 RC3) | sí | **ALREADY_INTEGRATED** en RC3 | RC3 18/18 + 150k | medio en WT sucio |
| **CAC / recepción** | `TC-ERP-cac-*` | `152a58fd`, `6ed57f76` | 32–47 | sí vía RC3 consolidado | sí | **PARTIALLY_INTEGRATED** — WIP docs/artefactos locales | CAC cert histórica | medio |
| **Taller / QC listo** | `hotfix/workshop-qc` · consolidated | `4a106837` / RC3 | 0 | sí | sí | **ALREADY_INTEGRATED** | workshop P1 gate | bajo |
| **Seguridad series/PX RPC** | RC3 | `c836a885`, `2f8f102e` | — | sí | sí | **ALREADY_INTEGRATED** | security QA evidencia | bajo |
| **UI/UX gobierno** | `0059431e` | develop | — | sí | no | **UNIQUE_FUNCTIONAL** (health flags) | build PASS unified | bajo tras deploy |
| **Migraciones Supabase** | repo `supabase/migrations` | develop | sin Δ en unified | 362 archivos OK | subset prod aplicado | **ALREADY_INTEGRATED** | `governance:migrations:check` PASS | **CONFLICT** si se copian dirs WT con migraciones duplicadas |
| **Feature flags** | `.env.local` / Vercel | local prod-ref | gitignored | paridad manual | 6 flags DSP/G985 | **DOCUMENTATION** | health local pendiente dev | medio |
| **integrate/dsp-pallet-v1** | `TC-ERP` rama | `ddd98a07` | — | sustituido por `0059431e` | — | **CONFLICT** — commit `544c2560` mezcla tarimas+reporting | no cherry-pick | **alto** |
| **consolidated-v1 docs** | `3987e5de` | +1 commit vs RC3 | 47 | opcional | no | **DOCUMENTATION** | — | bajo |
| **Playwright / smoke prod** | scripts `scripts/qa/*` | varios WT | en untracked | parcial | — | **TEST_ONLY** / **UNKNOWN** | **BLOQUEADO** sin AUTH02 | — |

## Dictamen parcial

- **Base de consolidación (Fase 4):** `recovery/tc-erp-unified-001` @ `0059431e` — evidencia gates en `VALIDATION.md`.
- **No** declarar `TC_ERP_UNIFIED_READY`: quedan 224 porcelain en worktrees legados, Playwright/smoke prod sin credenciales, y integración selectiva SAP/CAC/DSP WIP sin triage archivo a archivo.