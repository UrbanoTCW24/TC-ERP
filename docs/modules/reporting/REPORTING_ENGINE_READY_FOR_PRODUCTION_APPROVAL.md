# REPORTING_ENGINE_READY_FOR_PRODUCTION_APPROVAL

**Rama:** `integrate/reporting-engine-v1`  
**RC certificado QA:** `reporting-engine-v1.0.0-rc1` @ `5d1c4138` (9/9 aislado)  
**Candidato prod (renumber):** commit RC2 — migraciones **344–346** (sin colisión G985/Tarimas)  
**Producción:** `gpvocfptmsskgfpacadl` — **no** aplicar sin GO explícito y PITR.

---

## 1. Colisión de numeración — resuelta en código

| Versión repo (reporting) | Archivo CENAM | Colisión anterior |
|--------------------------|---------------|-------------------|
| **344** | `344_cenam_report_snapshot_access_hardening.sql` | `337_sap_g985_publish_snapshot_no_stg_id` (TC-ERP-SAP) |
| **345** | `345_cenam_refresh_reception_source_fix.sql` | `338_sap_imports_storage_hardening` (prod `20261224032912`) |
| **346** | `346_cenam_rpc_reportes_export_authz.sql` | Libre en prod/worktrees inspeccionados |

**Disponibilidad verificada:** sin archivos `344_*`, `345_*`, `346_*` en `TC-ERP`, `TC-ERP-SAP`, ni nombres CENAM en `schema_migrations` prod.

**Intacto:** `243`, `244`; tarimas **341–343** ya en prod; G985 **290** + **338** SAP en prod.

---

## 2. Paquete SQL productivo (orden obligatorio)

```
243_cenam_report_etl.sql
  → 244_cenam_report_sap_fields.sql
  → 344_cenam_report_snapshot_access_hardening.sql
  → 345_cenam_refresh_reception_source_fix.sql
  → 346_cenam_rpc_reportes_export_authz.sql
```

| Paso | Impacto |
|------|---------|
| 243–244 | Tabla `cenam_report_snapshot`, RPC refresh/get, ETL, helpers SAP |
| 344 | Revoca SELECT PostgREST en snapshot; política abierta eliminada |
| 345 | Refresh alineado a `reception_source` enum (`px`) |
| 346 | `app_can('Reportes','export')` en get/refresh |

**Dependencias prod (lectura 2026-12-27):** `app_can` existe; CENAM tabla/RPC **ausentes** (estado esperado pre-GO).

**Aplicación:** SQL íntegro por archivo (Migration repair / SQL Editor / `apply_migration` MCP). **No** `db push` masivo. **No** insertar filas falsas en `schema_migrations`.

Post-apply: `NOTIFY pgrst, 'reload schema';`  
Verificación: `supabase/scripts/qa/verify_cenam_migrations_344_346.sql`

---

## 3. Paridad QA vs paquete versionado

- QA aislado histórico pudo registrar `245`/`246` o `337`–`339` manualmente; **contenido** equivale a **344–346**.
- Re-aplicación idempotente de **344–346** en aislado `54332` verificada (`auth_select_snapshot=f`, `refresh_345_px_enum_fix=t`, `refresh/get_346_reportes_export=t`).
- **Grants QA** (`grant_isolated_reporting_service_role.sql`, `grant_isolated_authenticated_cenam_enrichment.sql`) son **solo aislado** — no son dependencia productiva del paquete SQL.

---

## 4. Certificación (evidencia)

| Ítem | Estado |
|------|--------|
| `REPORTING_ENGINE_QA_PASS_9_OF_9` | RC1 @ `5d1c4138`, evidencia `artifacts/reporting-cert/2026-12-27-22-38-48` |
| CENAM refresh x2 / JWT | OK en certify aislado |
| Seguridad CENAM | `CENAM_QA_SECURITY_PASS` (anon, SELECT directo, sin permisos ERP, export auth) |
| Vitest reporting | 30/30 |
| `npm run build` | OK |
| SAP spot-check | Script `cenam-sap-field-spotcheck.mts` exige **samples > 0** (columna `SN` en Ingresos); re-ejecutar tras RC2 en QA |

**Clasificación datos:** CENAM dic-2026 mezcla **datos aislado reales** + **fixtures** (seed scripts); no sustituye certificación CENAM con mes productivo hasta post-GO.

---

## 5. Backup / rollback

- **PITR / backup:** confirmar en Dashboard Supabase **antes** del GO.
- **Rollback total:** `docs/modules/reporting/CENAM-PROD-ROLLBACK.md`
- **Rollback parcial 346:** re-aplicar cuerpo refresh/get de **345** (sin `app_can`) si hubiera bloqueo operativo de permisos.

---

## 6. Post-GO (productivo)

1. Aplicar paquete 243 → 346.
2. `verify_cenam_migrations_344_346.sql` en prod (solo lectura post-apply).
3. Usuario con `Reportes` **export** (p. ej. GERENTE GENERAL / rol con `can_export`).
4. `REPORTING_CERT_GO=1 REPORTING_CERT_ONLY=CENAM_REFURBISHED` con mes con actividad real.
5. Matriz 9 reportes productiva (`REPORTING_CERT_GO=1`).

---

## 7. Integración / Vercel (sin ejecutar)

- **Merge objetivo:** `integrate/reporting-engine-v1` → rama de release acordada (sin mezclar `dsp-pallet-v1` como SSOT reporting).
- **Deploy:** tras GO SQL + smoke CENAM prod; proyecto Vercel TC-ERP habitual.
- **Tags:** `reporting-engine-v1.0.0-rc1` (RC1, 337–339 en tree) preservado; **`reporting-engine-v1.0.0-rc2`** en commit renumber 344–346.

---

## Solicitud de autorización productiva

Se solicita **GO** para aplicar **únicamente** el paquete **243 → 244 → 344 → 345 → 346** en `gpvocfptmsskgfpacadl`, con ventana PITR y certificación CENAM post-apply con datos reales.

**Fuera de alcance de este GO:** cambios G985, Tarimas 341–343, PX obs, Taller, `npm run dev`, push/merge/deploy automático.