# Registro de migraciones SQL

## Reglas

- Numeración: prefijo `NNN_` en `supabase/migrations/`.
- Verificar duplicados: `npm run governance:migrations:check`
- No editar migraciones ya aplicadas en prod.
- Prod: solo incremental vía ventana; sin `db push` masivo.

## Bloque RC3 / prod (gpvocfptmsskgfpacadl) — 2026-12-28

| Nº | Archivo | Módulo | Prod |
|----|---------|--------|------|
| 305 | `305_prediag_bodega_ingreso_messages_and_guard.sql` | Bodega/CAC | ✅ |
| 316–317 | os_label / CAC classify | CAC | ✅ |
| 325–337 | PX obsoleto, G985 publish, dsp perf | PX/G985/Despacho | ✅ |
| 347 | `347_px_obs_g985_inventory_only_validation.sql` | PX Obsoleto | ✅ |
| 348 | `348_px_obs_g985_revoke_anon_execute.sql` | Seguridad PX G985 | ✅ |
| 349–352 | Hotfixes P0 + CAC series_active_service_order | Taller/KPI/CAC | ✅ |
| 353 | `353_dispatch_pallet_rpc_idempotency_rls.sql` | Seguridad RLS Tarimas | ✅ (2026-12-29) |
| 354 | `354_g985_intelligent_import_conflicts_and_versions.sql` | G985 conflictos + versiones | QA ✅ · prod ❌ |
| 355 | `355_part_deletion_requests_hardening.sql` | Seguridad Repuestos (sustituye a 232 en prod) | QA ✅ · prod ✅ (2027-01-01) |
| 356 | `356_cac_close_cycles_on_os_dispatch.sql` | CAC ciclos / closed_at | QA ✅ · prod ✅ (2027-01-01) |
| 357 | `357_warehouse_salida_parcial_marks_os_dispatched.sql` | Bodega salida parcial | QA ✅ (2027-01-01) · prod ❌ (revisar garantía con bodega) |
| 341–343 | tarimas G1 | Despacho | ✅ (previo) |
| 345–346 | CENAM | Reportes | ✅ (previo) |

**SHA-256:** calcular con `Get-FileHash` / `npm run governance:migrations:hash` (script futuro) antes de ventanas prod.

## Rollbacks de diseño

`supabase/rollbacks/347_*`, `325_*`, `333_*` — forward-fix preferido; PITR según `RELEASE_MANAGEMENT.md`.