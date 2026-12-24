# SAP-G985-RC003-QA-INFRA-UNBLOCK-001

**Fecha:** 2026-12-23  
**Objetivo:** Desbloquear infra para cerrar [RC003-PREVIEW-CERT-001](./SAP-G985-RC003-PREVIEW-CERT-001.md) sin repetir fases dev ya certificadas.

## Dictamen

**`PREVIEW_BLOCKED`** — pendiente **aprobación de coste Supabase** (~**USD 10/mes** por proyecto nuevo) y provisión de **credenciales QA** en Vercel `tc-erp-qa`.

No **`READY_FOR_PRODUCTION_APPROVAL`** hasta ejecutar 3×149 159 + capacidad + Playwright en Preview real.

**Producción:** sin merge, sin deploy `tc-erp`, sin escritura/migraciones en `gpvocfptmsskgfpacadl`.

---

## 1. GitHub / documentación

| Ítem | Estado |
|------|--------|
| Push docs + artefactos cert (sin secretos/XLSX/logs) | Commit documental en rama `release/sap-g985-rc003-sap-only` |
| PR #2 Draft | Se mantiene |
| Vitest 63 vs 65 | **Aceptado** — 2 tests `parseSapObsoletoCatalogFile` (PX-OBS) fuera de alcance G985 sap-only |
| SHA post-doc | Ver JSON `git.headShaAfterDoc` |

**Secret scan (archivos a publicar):** solo refs de proyecto prod `gpvocfptmsskgfpacadl` como identificador bloqueado; sin keys, tokens ni XLSX.

---

## 2. Supabase QA (`tc-erp-qa`)

| Consulta | Resultado |
|----------|-----------|
| Org | `cthvaeknahazukqtkowz` (GU-DESPACHO) |
| Coste **proyecto nuevo** | **USD 10/mes** (`get_cost` type `project`) |
| Coste **branch** (alternativa) | ~USD 0.01344/hora (`get_cost` type `branch`) |
| Proyecto `tc-erp-qa` existente | **No** — **no se creó** sin aprobación explícita de coste |

### Plan de provisión (post-aprobación)

1. Crear proyecto **`tc-erp-qa`**, región **`us-west-1`** o **`us-west-2`** (alineada a Vercel `iad`/US).
2. **No** tocar `lyhswvbchbgxhimmivim`, `lgtpleuvpaohrrgdkkkx`, ni **`gpvocfptmsskgfpacadl`**.
3. Aplicar **cadena completa** `supabase/migrations/` (esquema TC-ERP) vía `supabase db push` / pipeline CI — cientos de migraciones transitivas.
4. **SAP G985 clásico (alcance certificado):** garantizar al menos **`290`**, **`307`**, **`338`** aplicadas.
5. **`337` / publicación snapshot:** **no** aplicar sin cadena PX-OBS — `337` asume tabla `sap_g985_serial_inventory` (migración **`325`** no está en rama sap-only). Para v1 classic **prod-parity = 290+307+338** sin publish PX-OBS.
6. Fixtures: `ensureMinimalCatalog` + series sembradas (E2E); usuarios supervisor QA; desactivar crons/n8n/correo prod en env Preview.
7. Checklist aislamiento: `assertPreviewSupabaseUrl` en scripts QA (rechaza `gpvocfptmsskgfpacadl`).

---

## 3. Vercel QA (`tc-erp-qa`)

| Ítem | Estado |
|------|--------|
| Proyecto | `synergycores/tc-erp-qa` (creado en PREVIEW-CERT-001) |
| `tc-erp` productivo | **Sin modificación** |
| `vercel git connect` UrbanoTCW24/TC-ERP | **400** — falta permiso admin/write integración GitHub en el fork |
| Deploy manual | **Preparado** — `vercel deploy` desde SHA candidato con env QA (no usar HTTP 200 de otro proyecto) |
| Variables requeridas (Preview) | Ver tabla abajo |

### Variables Preview (`tc-erp-qa`)

| Variable | Notas |
|----------|--------|
| `NEXT_PUBLIC_SUPABASE_URL` | URL proyecto **tc-erp-qa** Supabase |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Anon QA |
| `SUPABASE_SERVICE_ROLE_KEY` | Solo server; **nunca** `NEXT_PUBLIC_*` |
| `NEXT_PUBLIC_SAP_G985_IMPORT_V1` | `1` |
| `SAP_G985_IMPORT_V1` | `1` (server) |
| — | **No** `SAP_G985_IMPORT_V1_ALLOW_PRODUCTION` |
| — | **No** URL/ref `gpvocfptmsskgfpacadl` |

Validación hostname: scripts exigen host `tc-erp-qa` o `*-synergycores.vercel.app` del deploy QA.

---

## 4–6. Certificación funcional (pendiente ejecución)

Scripts añadidos (no sustituyen Docker como evidencia contractual):

| Script | Propósito |
|--------|-----------|
| `scripts/qa/sap-g985-mvp-etl-001-e2e.mts` | Modo cloud con `SAP_G985_PREVIEW_CERT=1` |
| `scripts/qa/sap-g985-rc003-preview-e2e-triple.mts` | 3×149 159 |
| `scripts/qa/sap-g985-rc003-preview-capacity.mts` | Tamaños progresivos hasta ~49 MiB |
| `scripts/qa/sap-g985-rc003-playwright-smoke.mts` | Smoke UI Integración SAP |

**Env de corrida (operador):**

- `LAB_GATE_E2E_BASE_URL=https://…tc-erp-qa…`
- `QA_SUPABASE_URL`, `QA_SUPABASE_ANON_KEY`, `QA_SUPABASE_SERVICE_ROLE_KEY`
- `QA_DATABASE_URL` (pooler Postgres, seed + asserts SQL)
- `SAP_G985_PREVIEW_CERT=1`

---

## 7. Cierre productivo (borrador)

Tras **PASS** Preview:

1. **Migraciones prod mínimas G985 v1:** `338` (Storage hardening); baseline ya `290`+`307`.
2. **Flag:** activar `SAP_G985_IMPORT_V1` en prod solo tras RELEASE-004 / ventana aprobada.
3. **Rollback app:** redeploy Vercel commit anterior; flag off.
4. **Rollback datos:** backup pre-migración; jobs `sap_import_jobs` y objetos Storage conservados (política no borrado).

---

## Alternativa branch (elección stakeholder)

| | Proyecto nuevo `tc-erp-qa` | Branch Supabase |
|--|---------------------------|-----------------|
| Coste | USD **10/mes** | ~USD **0.01344/h** |
| Datos prod | No aplica | **No copia datos prod** (BD fresca + migraciones del repo padre) |
| Ref Preview | Ref nuevo ≠ `gpvocfptmsskgfpacadl` | Ref de branch **distinto** al prod |
| Política RC-003 | Cumple “proyecto independiente” | **Conflicto** con “excluir proyecto productivo” — el branch se **crea bajo** `gpvocfptmsskgfpacadl` (sin escribir en BD prod) |

**Recomendación:** si la política exige **cero vínculo** al proyecto prod, solo sirve **proyecto nuevo**. Si se acepta branch bajo el padre **solo** con BD aislada y ref distinto, hay que autorizar explícitamente `create_branch` + `confirm_cost` (hourly).

## Autorización solicitada

**Supabase:** proyecto nuevo **USD 10/mes** **o** branch (hourly) con OK explícito sobre padre `gpvocfptmsskgfpacadl`.

**GitHub:** conceder a Vercel (cuenta `synergycores`) acceso **admin** o **install + write** en `UrbanoTCW24/TC-ERP`, **o** autorizar solo deploy manual CLI + env Preview.

## Git (documental)

- **SHA certificado documental:** `3e383b1c9…` (`docs(sap): RC003 QA infra unblock and Preview cert harness`)
- Push: `urbano/release/sap-g985-rc003-sap-only` → PR **#2** (Draft).