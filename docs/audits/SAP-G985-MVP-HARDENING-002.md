# SAP-G985-IMPORT-001 — MVP-HARDENING-002

**Fecha:** 2026-12-22  
**Worktree:** `C:\Users\Usuario01\TC-ERP-SAP`  
**Rama:** `feature/sap-g985-import-001` (base post `657e9d6` MVP-ETL-001)  
**Alcance:** certificar y preparar prod del importador G985 v1 sin rediseñar ETL. Sin push, deploy, migraciones Cloud ni flag en prod.

## Dictamen ejecutivo — MVP-HARDENING-002-CLOSE

**Dictamen:** `HARDENING_PASS` (2026-12-23). Evidencia consolidada: `artifacts/sap-g985-mvp-hardening-002.json`.  
**RELEASE-CANDIDATE-003:** autorización pendiente — ver `rc003Blockers` en el JSON (Perfil A, Preview, estrés 50 MiB).

| Área | Prioridad | Estado | Nota |
|------|-----------|--------|------|
| Seguridad Storage + G1 | P0 | **PASS 20/20** | `338`; carpeta única + magic 4B + **purge** Storage en confirm; T10/T15 con bytes efectivos 0 |
| Idempotencia `process` | P0 | Script + unit | Doble `POST process` mismo job |
| Integridad conflictos | P0 | Script | Material/valoración contradictoria |
| Migraciones 290→337 | P0 | Documentado | Perfil B en aislado; perfil A vía noop publish |
| Benchmark 3×150k | P1 | Hereda MVP-ETL | Re-ejecutable `sap-g985-mvp-etl-001-e2e.mts` |
| Vercel / Preview | P0 | Checklist | Sin asumir paridad localhost |
| Feature flag QA | P0 | **Implementado** | `dev:isolated` preserva `SAP_G985_IMPORT_V1` (default `1` en QA) |

### Ejecución cierre (aislado)

| Suite | Resultado |
|-------|-----------|
| `sap-g985-import-001-g1-cert.mts` | **PASS T01–T20** (`artifacts/sap-g985-import-001-g1-cert.json`) |
| `sap-g985-storage-security-p0.mts` | PASS (7 checks, migración `338`) |
| `sap-g985-mvp-hardening-002-concurrency.mts` | PASS (2 jobs paralelos + doble `process`) |
| `sap-g985-mvp-hardening-002-idempotency.mts` | PASS |
| `sap-g985-mvp-hardening-002-integrity.mts` | PASS |
| Benchmark 3×149 159 | Timings en `sap-g985-mvp-hardening-002-benchmark.json`; referencia ETL `sap-g985-mvp-etl-001-e2e.json` (~92 s `process`) |
| Vitest `src/lib/sap/` | 65/65 PASS |

## 1. Seguridad Storage (P0)

### Cambios

- **`338_sap_imports_storage_hardening.sql`:** elimina políticas `sap_imports_user_update` y `sap_imports_user_delete` (propuesta G1 SQL).
- **`scripts/qa/sap-g985-storage-qa.ts`:** utilidades `storageObjectByteSize`, `tusCreateAndUpload`.
- **G1-T10 / G1-T15:** el PASS exige **0 bytes** en la ruta forjada / tras firma inválida, no solo HTTP 201.

### Matriz ampliada

| ID | Script | Intención |
|----|--------|-----------|
| G1-T01–T20 | `sap-g985-import-001-g1-cert.mts` | Regresión transferencia |
| STG-* | `sap-g985-storage-security-p0.mts` | Ruta ajena, políticas, control legit |

### SHA-256 ↔ ETL

`process` calcula hash en `stageSapImportJob` (`parseSapUploadBuffer`) y persiste `file_hash` en el job antes de staging. El cliente no recibe series; la conciliación E2E compara el hash del job con SHA-256 local del XLSX subido.

### Riesgo conocido (stack local)

Si Supabase Storage local acepta JWT + firma inválida pero **no materializa** objeto (`bytes=0`), G1-T15 pasa. Si materializa bytes con firma inválida, es **FAIL** y requiere validación en Preview/prod (Storage gestionado).

## 2. Estabilidad e idempotencia (P0)

| Prueba | Cobertura actual | Artefacto |
|--------|------------------|-----------|
| Doble `POST process` | `sap-g985-mvp-hardening-002-idempotency.mts` + `sapEtlJobService.test.ts` | `artifacts/sap-g985-mvp-hardening-002-idempotency.json` |
| Job `completed` re-entrante | `processSapImportJobEtl` retorna sin re-finalizar | unit test |
| Dos importaciones simultáneas | Pendiente automatización | manual / siguiente iteración |
| Cierre navegador / reload | Job durable en `sap_import_jobs`; UI v1 no depende de `sessionStorage` para `process` | diseño G1 |
| Interrupción staging/finalize | Reintento `process` reanuda por `current_batch` / estado | código 657e9d6 |

No se añadió cola ni motor nuevo.

## 3. Benchmark (P1)

Referencia MVP-ETL (1 corrida 149 159 filas): transfer ~3.7s, process HTTP ~92s, finalize SQL ~16s, 15 RPC staging.

Repetición: `npx tsx scripts/qa/sap-g985-mvp-etl-001-e2e.mts` ×3 (anotar min/prom/máx en `artifacts/`).

Memoria RSS/heap del proceso Next no instrumentada en esta fase (evitar cambios en ruta `process` solo por métricas). Estrés ~50 MiB: variable `MVP_ETL_ROW_COUNT` + padding en generador G1 (`growUntil`).

## 4. Compatibilidad Vercel (P0)

| Parámetro | Repo / código | Acción prod |
|-----------|---------------|-------------|
| `maxDuration` | `process` = **300** s (`route.ts`) | Confirmar plan Pro/Fluid en dashboard |
| Body/response | `process` body `{}`; sin `serials` en JSON | OK diseño |
| Parse en servidor | Storage → download en Node | XLSX no viaja en request |
| Margen tiempo | ~92s local vs 300s límite | **Preview obligatorio** antes de prod |
| `vercel.json` | Sin `functions` override | Hereda defaults proyecto |

**Preview (posterior):** rama + Supabase branch/staging + `SAP_G985_IMPORT_V1=1` solo en Preview; nunca prod hasta gate explícito.

## 5. Migraciones (P0)

| Migración | Rol | Prod hoy | QA aislado |
|-----------|-----|----------|------------|
| 290 | Jobs, staging, finalize base, bucket | Sí | Sí |
| 307 | `sap_sync_matches_finalize` perf | Sí | Sí |
| 319 (nombre histórico) | — | **No archivo**; timeout cubierto en **325** | vía 325 |
| 325 | finalize 300s + publish snapshot | No | Sí |
| 326 | catálogo obsoleto upload | No | Sí |
| 333 | dedupe snapshot + `stg.id` bug | No | Sí (corregido por **337**) |
| 335 | grants lookup PX | No | Sí |
| 337 | ORDER BY sin `stg.id` | No | Sí |
| 338 | Storage sin UPDATE/DELETE | No | aplicar en reset |

### Perfiles QA

- **B (candidato):** `supabase:isolated:reset` con migraciones completas incl. 337+338.
- **A (paridad prod sin PX publish):** tras reset, `scripts/qa/fixtures/schema-a-prod-parity-publish-noop.sql` y E2E `process` (cruce sin TRUNCATE inventario PX).

Conjunto **mínimo recomendado para prod (v1 + ~150k):** `290` + `307` + `325` + `337` (si se aplica `333`; si prod no tiene `333`, `337` solo si se despliega `333`). PX (`326`/`335`) solo si se habilita lookup obsoleto.

## 6. Integridad de información

| Caso | Verificación |
|------|----------------|
| Duplicados exactos | Parser cuenta; staging PK `(job_id, serial_normalized)` |
| Material/valoración contradictoria | `assertSapSerialIndexConsistency` → `process` falla (`sap-g985-mvp-hardening-002-integrity.mts`) |
| Sin coincidencia / despachados / obsoletos | Lógica `sap_job_finalize_etl` (325) — regresión vía seeds MVP-ETL |
| Finalize fallido | Job `failed` + staging consultable para reintento |

## 7. Regresión operativa

Ejecutar en gate posterior (fuera de alcance hora-cero):

- `npm run lint`, `npm run build:isolated`, `npm run test:unit` (filtro sap).
- Smoke módulos operativos con import concurrente.

## 8. Feature flag

- **`scripts/dev-isolated.ps1`:** conserva `SAP_G985_IMPORT_V1` / `NEXT_PUBLIC_SAP_G985_IMPORT_V1` del archivo previo o env; default `1` en QA aislado.
- **Prod:** `isSapG985ImportV1Enabled()` bloquea `VERCEL_ENV=production` salvo `SAP_G985_IMPORT_V1_ALLOW_PRODUCTION` (no usar hasta gate).
- **Activación futura segura:** Preview con flag → cert E2E → migraciones mínimas → ventana operativa → flag prod + monitoreo.

## 9. Comandos QA (orden sugerido)

```powershell
cd C:\Users\Usuario01\TC-ERP-SAP
npm run supabase:isolated:reset   # incluye 337+338 tras commit
npm run dev:isolated                # flag G985 en .env.isolated.qa
npx tsx scripts/qa/sap-g985-storage-security-p0.mts
npx tsx scripts/qa/sap-g985-import-001-g1-cert.mts
npx tsx scripts/qa/sap-g985-mvp-hardening-002-idempotency.mts
npx tsx scripts/qa/sap-g985-mvp-hardening-002-integrity.mts
npx tsx scripts/qa/sap-g985-mvp-etl-001-e2e.mts
```

## Artefactos esperados

- `artifacts/sap-g985-import-001-g1-cert.json`
- `artifacts/sap-g985-mvp-hardening-002-idempotency.json`
- `artifacts/sap-g985-mvp-hardening-002-integrity.json`
- `artifacts/sap-g985-mvp-etl-001-e2e.json`

## Referencias

- [SAP-G985-IMPORT-001.md](./SAP-G985-IMPORT-001.md) (MVP-ETL-001)
- [SAP-G985-IMPORT-001-G1-SQL-PROPUESTA.md](../architecture/SAP-G985-IMPORT-001-G1-SQL-PROPUESTA.md)