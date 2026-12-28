# RECOVERY 002 — Auditoría de stashes

**Regla:** sin `stash pop` / `stash drop`. Exportación: `RECOVERY-001-2026-12-28/stashes/*.patch`

| # | Mensaje | Rama origen | Clasificación | vs unified (`7128fcdc`) | Recomendación |
|---|---------|-------------|---------------|-------------------------|---------------|
| 0 | wip-untracked-reporting-docs | integrate/dsp-pallet-v1 | DOCUMENTATION / TEST_ONLY | Docs CENAM + scripts QA reporting | **No aplicar** en bloque; revisar si docs ya en `docs/modules/reporting` RC3 |
| 1 | wip-reporting-local | integrate/dsp-pallet-v1 | TEST_ONLY | Δ `reporting-engine-certify.mts` | Extraer diff puntual si certify diverge; no stash apply |
| 2 | dsp-wip | integrate/dsp-pallet-v1 | **REGRESSION_RISK** | Mezcla tarimas + reporting + recepción + SAP (~40 archivos) | **No aplicar**; cherry-pick archivo a archivo tras diff vs `0059431e` |
| 3 | ENTREGA-DEFINITIVA out-of-scope | feature/dsp-pallet-001 | DOCUMENTATION / **MIGRATION** | Incluye `342_*.sql`, roleGuard, screenshots | Solo recuperar evidencia; **no** reintroducir migración si ya en RC3 |
| 4 | p0-pre-hotfix-branch | feat/cac-return-kpi-d1-catalog | PARTIALLY_INTEGRATED | CAC/taller/cron/middleware masivo | Descartar para unified salvo commit aislado CAC ya certificado |
| 5 | w8-tmp | hotfix/workshop-qc-current-status | GENERATED_ARTIFACT | `.next-isolated-cac/*` build | **Ignorar** (artefacto regenerable) |
| 6 | phase1-audit-temp | security/hardening-master-plan | GENERATED_ARTIFACT + DOCUMENTATION | `.next-isolated/*` + SH-01 doc | Solo documento `SH-01` si no duplica RC3; ignorar `.next` |

## Stash@{2} — áreas funcionales (prioridad Fase 5)

- **Despacho/tarimas:** `tarimas/*`, `EquipoListoPanel`, APIs pallets — comparar con RC3 antes de cualquier recuperación.
- **Reporting:** `dispatch-batch-report`, `ops-monthly-tech-report` — coincide con riesgo commit `544c2560`.
- **Recepción PX:** `pxObsoleteSapValidation`, `pxIncrementalApi` — verificar paridad RC3.
- **SAP:** `sapStorageUpload`, `import-jobs/prepare` — archivos núcleo G985 ya **iguales** RC3 ↔ WT SAP (ver VALIDATION SAP abajo).

## Verificación exportación

| Stash | Patch bytes | Restorable |
|-------|-------------|------------|
| 0 | meta only (untracked) | Lista 4 paths en `stash-0` export |
| 1 | ~1.9 KB | Sí (patch texto) |
| 2 | ~167 KB | Sí — **alto riesgo** |
| 3 | ~12 KB | Sí |
| 4 | ~105 KB | Sí |
| 5 | ~446 B + untracked build | Parcial |
| 6 | ~8 KB + untracked build | Parcial |