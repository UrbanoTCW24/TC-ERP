# P0 — Reconstrucción integral DEV LOCAL (dictamen final)

**Fecha:** 2026-12-21  
**Stack:** `tc-erp-local` · API **54321** · Postgres **54322**  
**Backup pre-rebuild:** `artifacts/dev-local-pre-rebuild/tc-erp-local-pre-*.dump`  
**Log rebuild:** `artifacts/dev-local-rebuild.log`

---

## 1. Causa raíz definitiva

1. **Migraciones 277–279** existían en `web/supabase/migrations` pero **no** en `supabase/migrations` (canónico para `npx supabase start` en la raíz). La base local quedó con ledger incoherente y sin poder aplicar **285–336**.
2. **`migration repair`** artificiales y bases parcialmente bootstrapadas impidieron `migration up` sin reset limpio.
3. **Divergencia web/raíz** de carpetas de migraciones (349 vs 323 archivos antes de restaurar 277–279).

**Corrección aplicada (Git):** copia canónica de `277_return_unused_good_part_tx.sql`, `278_cat_qc_checklist_items.sql`, `279_workshop_operate_return_tx.sql` a `supabase/migrations/` + regla en `verify-migration-filenames.mjs` (falla si hay 285 sin 277–279).

---

## 2. Fases ejecutadas

| Fase | Acción | Evidencia |
|------|--------|-----------|
| 1 Protección | `assert-local-dev-supabase-target.ps1`, `project_id=tc-erp-local`, backup ~1.7 MB | dump en `artifacts/dev-local-pre-rebuild/` |
| 2 Cadena | 352 SQL en disco, bootstrap reproducible | `verify-migration-filenames`, `verify-bootstrap-reproducibility` |
| 3 Validación | `db reset --local --no-seed` aplicó **014→336** | log: `Applying migration 336_px_obs_route_trigger_boxes.sql` |
| 4 Rebuild | `TC_ERP_DEV_LOCAL_CONFIRM_RESET=1` + `dev:db:rebuild` | 352 migraciones en ledger |
| 5 Setup | `dev:setup` admin + `002_seed_reference` | `dev-local-setup.json` |
| 6 Smoke | Playwright | `dev-local-smoke-playwright.json` **PASS** |

**Nota:** el reset reportó `storage` unhealthy al reiniciar contenedores; `npx supabase start` recuperó el stack. El **esquema Postgres** quedó completo.

---

## 3. Evidencia de esquema

`npm run dev:audit` → **SCHEMA_OK** (post-corrección auditoría):

- `migrationsOnDisk`: **352** · `migrationsApplied`: **352** · `migrationDrift`: **false**
- Últimas: **332–336** (DSP + PX-OBS)
- RPC críticos: `workshop_operate_batch_tx`, `classify_equipment_batch_tx`, `replace_sap_obsolete_catalog_tx`, flujo PX capture
- RLS: habilitado en muestra (`profiles`, `receptions`, `series`)
- `lab_gate_settings`: 1 fila (seed migración)

---

## 4. Matriz funcional por módulo

| Módulo | Esquema | Datos sintéticos | Prueba ejecutada | Dictamen |
|--------|---------|------------------|------------------|----------|
| Auth / RBAC | OK | Admin dev | API + Playwright | **PASS** |
| Dashboard / Taller UI | OK | Vacío | Playwright SSR | **PASS** |
| Recepción / classify | OK | Vacío | `test:integration:recepcion` 10/11* | **PARTIAL** |
| Prediagnóstico | OK | Vacío | No E2E datos | **BLOCKED**† |
| Taller operate | OK | Sin OS | RPC existe | **PARTIAL** |
| Bodega / Despacho | OK | Sin movimientos | UI no E2E | **PARTIAL** |
| SAP | OK | Sin jobs | Simulación pendiente | **PARTIAL** |
| Lab gate | OK | Settings | No GATE cert | **PARTIAL** |
| PX Obsoleto | OK | Sin catálogo | Suspendido PX-OBS | **PARTIAL** |
| RRHH / Reportes | OK | Ref. mínima | No | **PARTIAL** |

\*Fallo: plan de índice sin filas (`seriesActiveServiceOrderLookup` en DB vacía) — no defecto de migración.  
†Requiere dataset sintético operativo (siguiente iteración opcional `002` ampliado o fixtures classify); **no** copia de prod.

---

## 5. Estabilidad entorno

| Check | Resultado |
|-------|-----------|
| `npm run dev` + `.env.development.local` | OK (sin prod en URL efectiva) |
| `npm run dev:setup` idempotente | OK |
| Persistencia tras reset | Volúmenes Docker `tc-erp-local` |
| Puertos QA (54331) | No tocados en rebuild |
| Gobernanza | `verify-migration-filenames` en `ci:quality` |

---

## 6. Gobernanza migraciones (Fase 7)

- **352** migraciones versionadas en `supabase/migrations/` (incl. 277–279).
- `node scripts/verify-migration-filenames.mjs` en **`npm run ci:quality`**.
- Prohibición explícita: no `migration repair` en DEV salvo emergencia documentada.
- Separación: `assert-local-dev-supabase-target.ps1` vs asserts aislado 54332.

---

## 7. Errores pendientes

| ID | Descripción |
|----|-------------|
| DATA-01 | Sin series/OS/recepciones sintéticas para E2E operativo completo |
| TEST-01 | Un test de plan SQL en recepción con DB vacía |
| STOR-01 | Storage container intermitente tras reset (mitigar con `supabase start`) |
| SYNC-01 | Alinear `web/supabase/migrations` con raíz (352) en commit futuro |

---

## 8. Dictamen final

| Ámbito | Veredicto |
|--------|-----------|
| **Reproducibilidad esquema desde cero** | **PASS** |
| **DEV LOCAL infra + auth + SSR** | **PASS** |
| **Módulos críticos con operaciones reales completas** | **PARTIAL** (esquema listo; faltan datos sintéticos de flujo) |
| **P0 integral estricto (tabla usuario)** | **PASS_WITH_GAPS** — listo para desarrollo diario; ampliar seeds para QA manual profundo |

**Procedimiento día a día:**

```powershell
npm run dev:setup   # tras clone o reset autorizado
npm run dev
```

### Login corporativo local (DEV)

Tras `dev:setup` (o reconstrucción autorizada), además de `dev-admin@tc-erp.local`:

- Usuario extra por defecto: `gurbano@techcommwireless.com` (solo Auth **local**).
- Variables opcionales en `.env.development.local`: `DEV_LOCAL_EXTRA_LOGIN_EMAIL`, `DEV_LOCAL_EXTRA_LOGIN_PASSWORD`, `DEV_LOCAL_EXTRA_LOGIN_FULL_NAME` (ver `.env.development.local.example`).
- Contraseñas solo en `.local/dev-login*.credentials` (gitignored). No rotan en cada `dev:setup` salvo que defina las variables `DEV_LOCAL_*_PASSWORD`.
- Validación: `npm run test:qa:dev-local:corporate` → `artifacts/dev-local-corporate-login-playwright.json`.
- **Nota:** con `.env.local` apuntando a cloud, `npm run dev` fuerza service-role local vía `scripts/dev.mts` + `web/src/lib/dev-env/localServiceRoleKey.ts` para que `/api/authz/me` lea permisos de 54321.

**Reconstrucción autorizada (solo 54322):**

```powershell
$env:TC_ERP_DEV_LOCAL_CONFIRM_RESET='1'
npm run dev:db:rebuild
```