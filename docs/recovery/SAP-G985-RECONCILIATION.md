# RECOVERY 002 — SAP G985 (prioritario)

## Diff código (RC3 `5f5849eb` ↔ WT SAP `db39f6d6`)

| Archivo | Estado |
|---------|--------|
| `sapG985UploadConfirm.ts` | **Idéntico** |
| `sapG985UploadResume.ts` | **Idéntico** |
| `sapG985StorageObjectMeta.ts` | **Idéntico** |
| `sapImportAudit.ts` | **Idéntico** |
| `assertSapServerServiceRole.ts` | **Idéntico** |
| `import-jobs/[jobId]/process/route.ts` | **Idéntico** (sin diff nombre) |
| `338_sap_imports_storage_hardening.sql` | Presente en repo; sin diff vs RC3 en ruta auditada |

**Conclusión:** No hay integración SAP pendiente desde WT SAP hacia unified para el núcleo upload/TUS/confirm. WT SAP aporta **documentación y evidencia** (17 commits docs) más divergencia histórica ya absorbida en RC3.

## Escenarios E2E (Fase 6)

| Escenario | Estado |
|-----------|--------|
| Job uploading + interrupción Storage | **No ejecutado** (requiere aislado 54331 + credenciales) |
| Confirmación repetida / doble clic | Cubierto por tests unitarios históricos `sapG985*` en unified |
| TUS resume / tamaño / integridad | Tests `sapStorageUpload.test.ts` PASS en unified |
| 150k registros | Evidencia RC3 `63c785d5` / T16 — no re-run prod |
| Mensajes error módulo Recepción en UI SAP | **Pendiente** smoke UI manual |

## Recomendación recovery

- **No** cherry-pick rama SAP completa.
- Mantener unified en RC3+gobierno para SAP runtime.
- Re-ejecutar harness aislado cuando Docker QA esté disponible (`scripts/qa/sap-g985-*`).