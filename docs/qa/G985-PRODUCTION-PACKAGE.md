# G985 — paquete productivo único (pendiente GO)

**Estado:** certificado en QA aislado. **No aplicar SQL ni desplegar producción** hasta GO explícito y respaldo confirmado de `gpvocfptmsskgfpacadl`.

## Contenido del paquete

| Pieza | Valor |
|-------|--------|
| Migración | `supabase/migrations/354_g985_intelligent_import_conflicts_and_versions.sql` |
| SHA-256 migración | `13807F0ABF9E02CB109D6C9CCD4F0B637B73BD3EBA71E355ED20D6C2A115FBDB` |
| Base git | `develop` @ `7aa8bc6d` + implementación G985 en working tree (commit certificado pendiente de solicitud) |
| Evidencia | `artifacts/g985-intelligent-import/` |
| Dictámenes | `G985_INTELLIGENT_IMPORT_READY_FOR_PRODUCTION` · `G985_DATA_GOVERNANCE_PASS` |

353 ya está aplicada en prod (`dispatch_pallet_rpc_idempotency_rls`). El incremento G985 es **solo 354**.

## Variables existentes (no crear secretos nuevos)

Catálogo: `docs/governance/ENVIRONMENT_MATRIX.md`

- `SAP_G985_IMPORT_V1=1`
- `NEXT_PUBLIC_SAP_G985_IMPORT_V1=1`
- `SAP_G985_IMPORT_V1_ALLOW_PRODUCTION=1`
- `NEXT_PUBLIC_SAP_G985_IMPORT_V1_ALLOW_PRODUCTION=1`

Rebuild requerido si cambia cualquier `NEXT_PUBLIC_*`. Verificar post-deploy: `GET /api/health` → `build.flags`.

## Procedimiento de aplicación (cuando exista GO + backup)

1. Confirmar backup/PITR de prod `gpvocfptmsskgfpacadl` y anotar timestamp.
2. Congelar commit G985 (sin mezclar CAC/QC/Taller/KPI/Reporting).
3. Aplicar **solo** 354 incremental. Prohibido `db push` masivo.
4. Deploy Vercel del commit certificado.
5. Smoke autenticado: import G985, job `completed` o `completed_with_observations`, PX conflicto ≠ no encontrado, Tarimas `SAP_SERIAL_CONFLICT` ≠ `SCAN_NOT_FOUND`.

## Rollback

**App:** redeploy del deployment Vercel anterior (`7ae1fc99` / URL previa en notas de release). Conservar deployment ID actual antes del cambio.

**DB (preferido):** restaurar PITR/backup tomado en el paso 1. Forward-fix preferido frente a DROP.

**DB (ventana acordada, solo tras backup):** reponer cuerpos previos de

- `sap_g985_publish_inventory_snapshot`
- `sap_job_finalize_etl`
- `sap_g985_px_obsolete_scan_preflight`
- `capture_px_equipment_tx`
- `dispatch_pallet_scan_add_tx`

desde migraciones 337/347/353. Conservar `sap_g985_import_inconsistencies` y `sap_g985_inventory_versions` hasta extraer evidencia. No reescribir 290 / 337 / 347 / 348.

## Resultado QA aislado (archivo real)

Archivo `G985 09.11.26.XLSX` · hash `3a835881092795624fed4a71b15a75467f889754ad70382321ea307e207d9136`

- 149159 filas originales
- 6 series en conflicto (12 filas variantes) conservadas en `sap_g985_import_inconsistencies`, ausentes de `sap_g985_serial_inventory`
- 149143 series válidas publicadas
- 149147 = 149159 − 12 filas de conflicto; 149147 − 4 series con longitud > 80 = 149143

Job `cf8a9cfd-9936-4dab-b03a-807495039c3a` · `completed_with_observations` · snapshot único versionado.
