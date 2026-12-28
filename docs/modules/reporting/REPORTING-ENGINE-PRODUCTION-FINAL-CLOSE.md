# REPORTING ENGINE — Cierre producción (final)

**Dictamen funcional:** `REPORTING_ENGINE_PRODUCTION_PASS_9_OF_9`  
**Proyecto:** `gpvocfptmsskgfpacadl`  
**Rama:** `integrate/reporting-engine-v1`  
**RC preservados:** `reporting-engine-v1.0.0-rc1` (`5d1c4138`), `reporting-engine-v1.0.0-rc2` (`7eb4e803`)  
**Release tag (post-cert scripts):** `reporting-engine-v1.0.0`  
**Fecha cierre:** 2026-12-27 (UTC-6)

---

## 1. Certificación 9/9 (backend, datos reales)

Evidencia local (gitignore): `artifacts/reporting-cert/2026-12-27-23-32-07/`

| Artefacto | Uso |
|-----------|-----|
| `reporting-engine-certify.json` / `.md` | Matriz 9 reportes, tiempos, filas |
| `CENAM_REFURBISHED_2026-12.xlsx` | Excel CENAM productivo (JWT, sin fixtures) |
| `artifacts/reporting-cert/2026-12-27-prod-cenam/phase-3-security.json` | Gate RBAC CENAM |

Variables de certificación productiva: `REPORTING_CERT_PROD=1`, `REPORTING_CERT_GO=1`, `REPORTING_CERT_STRICT_NON_EMPTY=1`, credenciales JWT vía `TC_ERP_QA_LOGIN_*` (usuario efímero, ya desactivado).

---

## 2. Auditoría CENAM — orden real en `schema_migrations`

**Orden lógico aplicado:** 243 → 244 → 344 → 345 → 346 (SQL RC2).

**Registro temporal en prod** (no borrar, no re-aplicar):

| version | name | Notas |
|---------|------|--------|
| 20261227232926 | 243_cenam_report_etl | OK |
| 20261227232932 | 244_cenam_report_sap_fields | OK |
| 20261227232931 | 344_cenam_report_snapshot_access_hardening | OK |
| 20261227232935 | 346_cenam_rpc_reportes_export_authz | Primera aplicación |
| 20261227233008 | 345_cenam_refresh_reception_source_fix | Tras carrera 345∥346 |
| 20261227233011 | 346_cenam_rpc_reportes_export_authz_reapply | Restaura `app_can` tras 345 |

**Incidencia:** aplicación paralela 345/346 dejó `refresh` sin `app_can` hasta reaplicar **346** en serie. Estado final verificado: enum `reception_source`, `app_can('Reportes','export')` en get y refresh.

---

## 3. RPC — EXECUTE y mínimo privilegio (propuesta, sin SQL prod)

Estado observado (`has_function_privilege`):

| Función | `anon` EXECUTE | `authenticated` EXECUTE |
|---------|----------------|-------------------------|
| `refresh_cenam_report_snapshot` | **true** | true |
| `get_cenam_report_snapshot` | **true** | true |

**Mitigación runtime actual:** ambas RPC exigen `auth.uid()` y `app_can('Reportes','export')` (346); prueba anon → bloqueado (`Not authenticated` / permiso).

**Propuesta futura (migración dedicada, fuera de este cierre):**

```sql
REVOKE EXECUTE ON FUNCTION public.refresh_cenam_report_snapshot(int, text, int) FROM anon;
REVOKE EXECUTE ON FUNCTION public.get_cenam_report_snapshot(int, text, int, int) FROM anon;
-- Mantener GRANT EXECUTE TO authenticated (243).
NOTIFY pgrst, 'reload schema';
```

Objetivo: alinear PostgREST con mínimo privilegio sin depender solo de controles dentro del cuerpo PL/pgSQL.

---

## 4. SAP spot-check (completado)

- **Destino:** `gpvocfptmsskgfpacadl` vía Supabase MCP `execute_sql` (30 series).
- **XLSX:** `CENAM_REFURBISHED_2026-12.xlsx`, hoja **Libro 1 - Ingresos**.
- **Resultado:** `artifacts/reporting-cert/2026-12-27-prod-close/cenam-sap-spotcheck.json` — **`CENAM_SAP_SPOTCHECK_PASS`** (30/30 en `series`, material SAP alineado, tecnología vía `normalize_report_tech_name` como en ETL 243).

---

## 5. Usuario temporal de certificación

| Campo | Valor |
|-------|--------|
| Email | `reporting-prod-cert-20261227@tc-erp.internal` |
| UUID | `dab821f2-fcc7-4743-882a-aa5af888de8a` |

**Acciones realizadas (sin borrar Auth):**

- Eliminada fila `user_roles` (**GERENTE GENERAL**).
- `profiles.is_active = false`.
- `auth.sessions` y `auth.refresh_tokens` purgados para el UUID.
- `auth.users.banned_until = 2099-12-31` + metadata `reporting_prod_cert_deactivated`.
- **No** se eliminaron usuarios operativos.

**Verificación:** `role_rows = 0`, `login_blocked = true`.

*(Intento Auth Admin API local falló por JWT service role malformado en `.env.local`; remediación vía SQL MCP.)*

---

## 6. Respaldo — desviación de procedimiento

- **Desviación:** no consta en chat ni en repo la **fecha/hora/zona** del respaldo/PITR previo al GO de instalación.
- **No se afirma** verificación previa al despliegue sin ese registro.
- **Post-instalación:** proyecto Supabase `ACTIVE_HEALTHY` (región `us-west-2`). Confirmar en Dashboard que el **PITR / backup** cubre la ventana **2026-12-27 ~23:29 UTC** (aplicación migraciones CENAM) y archivar captura para el acta.

---

## 7. Frontend / Vercel (pendiente publicación)

| Ítem | Estado |
|------|--------|
| SQL CENAM + motor centralizado en prod | **Instalado y certificado** |
| Deploy Vercel / flags UI reporting | **No ejecutado** (fuera de alcance) |

**Checklist pre-publicación Vercel (manual):**

- [ ] Rama de release mergeada según proceso interno (no hecho en este cierre).
- [ ] `USE_CENTRAL_REPORTING` / feature flags alineados en entorno Vercel.
- [ ] Smoke UI: export CENAM con usuario real **Reportes → export** (no usuario efímero).
- [ ] Verificar que PostgREST ve RPC post-`NOTIFY` en el entorno desplegado.

---

## 8. Scripts de certificación (commit de cierre)

- `scripts/qa/lib/reporting-qa-auth.mts` — `REPORTING_CERT_PROD=1` evita sobreescritura por `.env.isolated.qa`.
- `scripts/qa/reporting-engine-certify.mts` — idem; CENAM en prod vía JWT (`isProd`).

Sin nuevas fases de desarrollo del motor.