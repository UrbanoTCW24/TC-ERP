# G985 intelligent import — procedimiento único de publicación

**No aplicar en producción sin GO explícito y backup confirmado.**

## Camino

1. Código en `develop` (soft-fail + ETL + UI + gates PX/Tarimas).
2. Migración **`354_g985_intelligent_import_conflicts_and_versions.sql`**  
   (el plan citaba 353; 353 ya es `353_dispatch_pallet_rpc_idempotency_rls.sql`).
3. Certificar en QA (`lfykqayczlfkpiiccptu` o aislado `127.0.0.1:54331`).
4. Evidencia: `artifacts/g985-intelligent-import/`.
5. GO + backup prod `gpvocfptmsskgfpacadl`.
6. Aplicar **solo** 354 en prod (incremental).
7. Deploy Vercel del commit certificado.
8. Smoke: import G985, job `completed` o `completed_with_observations`, PX conflicto ≠ no encontrado.

## Prohibido

- `db push` masivo
- SQL prod / deploy sin GO
- Reescribir migraciones 290 / 337 / 347
- Inventario maestro paralelo
- match-batch legacy

## Dictámenes objetivo

- `G985_INTELLIGENT_IMPORT_READY_FOR_PRODUCTION` — emitido tras ETL aislado del archivo real + SHA
- `G985_DATA_GOVERNANCE_PASS` — emitido: historial, versión al publicar, RLS, snapshot fail-safe
- Paquete productivo (sin aplicar prod): `docs/qa/G985-PRODUCTION-PACKAGE.md`
