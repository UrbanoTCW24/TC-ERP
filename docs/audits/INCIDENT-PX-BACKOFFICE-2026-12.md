# Incidente Vercel — 1 dic 2026 (PX + Backoffice CAC)

**Revisión validada en código:** `c79365c` (`fix(tc-erp): eventos CAC en la misma TX que classify_equipment_batch (303)`).  
**Commits locales (esta entrega):** `4b154cd` (300–301) · `a402773` (302) · **`ed7cd97` (PX destino escaneo)** · **`c79365c` (CAC TX 303)**.  
**Rama release:** `release/incident-px-cac-2026-12` · **HEAD** **`d8ecfdc`**. Promoción prod **2 dic 2026** (DB 299–304 + Vercel `dpl_9pu9ymTfLKPyvU5jPe3Gx5wymFhj`).

**Referencia tráfico prod:** `31e5b402` (export bodega; no es parche PX).  
**~5 800 invocaciones:** total proyecto; atribución por ruta en Vercel **pendiente** (usar `source=px_box_saved_flags` en tráfico futuro).

---

## Sesión QA — 2 dic 2026 (continuación desde `ed04046`)

### Estado inicial / aislado

| Comprobación | Resultado |
|--------------|-----------|
| `git rev-parse HEAD` (cierre) | **a402773** |
| Proyecto Supabase aislado | **tc-erp-isolated-verify** |
| Next aislado `:3001` | **200** `/api/health` |
| Supabase aislado | API **54331**, DB **54332** (`.env.isolated.qa`) |
| Migraciones aplicadas (aislado) | **300**, **301**, **302** en `supabase_migrations.schema_migrations` |

### Comandos ejecutados (esta sesión)

```powershell
$env:CLASSIFY_FULL_DATABASE_URL='postgresql://postgres:postgres@127.0.0.1:54332/postgres'
$env:LAB_GATE_E2E_BASE_URL='http://127.0.0.1:3001'
# Claves ISOLATED_* desde .env.isolated.qa (incident-classify-concurrent)

# A — prediag
npx vitest run --project node "src/app/(erp)/recepcion/utils/pxBoxUtils.test.ts" `
  "src/modules/recepcion/server/pxPrediagBodegaGate.test.ts" `
  "src/modules/backoffice/prediagnostico/warehousePrediagGate.test.ts"
npx tsx scripts/qa/prediag-gate-smoke-isolated.mts

# B — classify idempotency (post 302)
npx vitest run --project node src/modules/recepcion/server/emitDomainEventIdempotency.test.ts
npx tsx scripts/qa/incident-next-classify-api.mts
npx tsx scripts/qa/incident-classify-concurrent-isolated.mts

# Sesión previa (sin hook UI)
npx tsx scripts/qa/incident-px-two-tabs-isolated.mts
npx tsx scripts/qa/incident-reconciliation-synthetic-isolated.mts
```

**Commits locales (sin push):**

| SHA | Mensaje |
|-----|---------|
| **4b154cd** | `feat(tc-erp): exigir prediagnostico antes de bodega en PX y CAC` |
| **a402773** | `fix(tc-erp): idempotencia de emit_domain_event en classify batch` |

Evidencia JSON local (no commitear): `.tmp-incident-*`, `.tmp-iso-*`.

---

## Cierre QA aislado — 2 dic 2026 (tarde, desde `c79365c`)

### Entorno

| Comprobación | Resultado |
|--------------|-----------|
| Proyecto | **tc-erp-isolated-verify** — API **54331**, DB **54332**, Next **localhost:3001** |
| Migraciones aislado | **300–303** (`303` aplicada vía `psql` + fila `schema_migrations`) |
| `git rev-parse HEAD` | **`c79365c`** |

### Comandos (sesión tarde)

```powershell
$env:CLASSIFY_FULL_DATABASE_URL='postgresql://postgres:postgres@127.0.0.1:54332/postgres'
$env:LAB_GATE_E2E_BASE_URL='http://localhost:3001'
# ISOLATED_* desde .env.isolated.qa

npx vitest run --project node src/modules/recepcion/application/px/*.test.ts
npx vitest run --project jsdom src/app/(erp)/recepcion/hooks/usePxBoxSavedPrediagFlags.test.tsx
npx tsx scripts/qa/incident-px-two-tabs-isolated.mts
npx tsx scripts/qa/incident-px-two-tabs-playwright.mts
npx tsx scripts/qa/incident-classify-qa-close.mts
npx tsx scripts/qa/prediag-gate-smoke-isolated.mts
$env:NEXT_PUBLIC_TC_ERP_RUNTIME_PROFILE='isolated-qa'; $env:NEXT_DIST_DIR='.next-isolated'; npm run build
```

### Resultado global (tarde)

| Gate | Estado |
|------|--------|
| CAC `incident-classify-qa-close.mts` (303, POST + reintento + concurrente + 2.ª op) | **PASS** — 5/5/4/4 eventos |
| Bodega prediag smoke | **PASS** — 6/6 |
| Vitest PX incidente (node + jsdom) | **PASS** — **18/18** |
| PX API dos pestañas (`incident-px-two-tabs-isolated.mts`) | **PASS** |
| PX Playwright dos pestañas UI + escaneo formulario | **BLOQUEADO** |
| `npm run build` (`.next-isolated`, perfil isolated-qa) | **PASS** |
| Conciliación prod / deploy Vercel | **PENDIENTE** (sin autorización) |

### Causa raíz PX (demostrada en código + Vitest)

| Divergencia | Corrección (`ed7cd97`) |
|-------------|------------------------|
| POST usaba estado React/`localStorage` compartido entre pestañas | Destino leído del **formulario** (`data-px-reception-id`, `data-px-box-id`, `data-px-box-code`) + `reconcile` ignora respuestas tardías |
| Enter escanea con slots DOM desfasados | `effectivePxScanSlotsForSubmit` prioriza inputs del formulario |
| Reanudar dejaba caja/series de otra sesión | `executeResumeReception` limpia `selectedBoxForScan` + `localStorage` + `currentScans` |
| Prediag consultaba ids de caja anterior al cambiar | `usePxBoxSavedPrediagFlags`: scope por caja, sin `setState` vacío en bucle, debounce por pestaña |

### Matriz PX — Playwright (última corrida, **FAIL**)

Reanudación **Continuar** alcanza dashboard y entra a caja (espera `h4` + snapshot GET **200**). Falla al escanear: **«Registrar Equipo» no visible** con dos contextos abiertos (tras reinicio Next sin bucle prediag).

| Paso | Caja visible | `receptionId` / `boxId` formulario | `boxId` POST | Persistencia |
|------|--------------|-----------------------------------|--------------|--------------|
| Corridas previas (pre-fix bucle prediag) | A/B | attrs alineados en Vitest | 6/6×200 en mejor corrida | serie en caja correcta (evidencia histórica `.tmp-incident-px-playwright-evidence.json`) |
| **2 dic tarde** (`c79365c`) | A/B tras Continuar | no alcanzado escaneo | — | **BLOQUEADO** antes del 1.er POST UI |

**Sustituto verificable:** Vitest destino DOM + hook **4/4**; API `incident-px-two-tabs-isolated.mts` — debounce por pestaña y cambio de caja.

### CAC — eventos por escenario (303, `incident-classify-qa-close.mts`)

| Escenario | OS | Eventos | eachOnce |
|-----------|----|---------|----------|
| 1.er POST (2 series) | 1 | **5** (`equipment.*` + 2×`cac.series.classified` + `cac.classify.batch_completed`) | **PASS** |
| Reintento idéntico | 1 | **5** (sin duplicados) | **PASS** |
| Dos POST concurrentes | 1 | **5** | **PASS** |
| Segunda operación (otro serial) | +1 | **+4** eventos nuevos | **PASS** |

**Hueco transaccional cerrado:** `cac.*` ya no dependen de emisión post-commit en Next (`classify-equipment-batch-runner.ts`); viven en `classify_equipment_batch_tx` vía `classify_equipment_batch_tx_emit_cac_events` (**303**). **302** conserva idempotencia `emit_domain_event`.

### Dictámenes (2 dic tarde)

| Ámbito | Veredicto | Primer bloqueante |
|--------|-----------|-------------------|
| **Release PX** (post `ed7cd97` + build) | **SOLO QA — DETENIDO** | Playwright dual-tab no completa matriz escaneo→POST→DB con UI real estable |
| **Corrección CAC transaccional** (`c79365c`) | **PASS en aislado** | **Prod:** migración **303** + validación conciliación solo lectura **PENDIENTE** |

---

## Cierre QA aislado — 2 dic 2026 (noche, desde `a402773`)

### Resultado global

| Gate | Estado |
|------|--------|
| CAC matriz (`incident-classify-qa-close.mts`) | **PASS** |
| CAC reintento / concurrente (2 series) | **PASS** — eventos **5** y **5**; concurrente **5** |
| Bodega prediag (`prediag-gate-smoke-isolated.mts`) | **PASS** — **6/6** (General + `in_validation` → Central) |
| Vitest incidente (node + jsdom) | **PASS** — **13/13** (incl. hook **3/3**) |
| PX dos pestañas **UI real** (Playwright + hook montado) | **BLOQUEADO** |
| `npm run build` en revisión release | **PENDIENTE** (no ejecutado: release detenido antes) |
| Push / Vercel / migraciones prod | **NO EJECUTADO** |

**Dictamen release:** **DETENIDO** — no se cumple la condición de salida PX (dos pestañas reales con `usePxBoxSavedPrediagFlags`).

### CAC — diferencia **5** frente a **4** eventos (evidencia)

| Escenario | `all_series` | Eventos esperados | Tipos (cada uno ×1) |
|-----------|--------------|-------------------|---------------------|
| Lote QA estándar (`incident-next-classify-api`) | **2** series | **5** | `equipment.batch_classified`, `equipment.classified`, `cac.series.classified`×2, `cac.classify.batch_completed` |
| 1 sola serie en unidad | **1** serie | **4** | sin el segundo `cac.series.classified` |
| Concurrente (alineado) | **2** series | **5** | misma canónica que reintento |
| Segundo serial distinto (misma recepción) | 1 | **4** | eventos **nuevos** con otro `correlationId` |

### PX — Playwright (`incident-px-two-tabs-playwright.mts`)

- Login UI en `:3001` **OK** (Supabase aislado).
- **BLOQUEADO:** la guía sembrada por SQL no aparece en el flujo PX incremental (“Recepciones pendientes en servidor”); no se alcanza `PxBoxDetailView` para medir GET con hook montado.
- **Cobertura sustituta:** `usePxBoxSavedPrediagFlags.test.tsx` **3/3** (debounce ≤2 GET, `source=px_box_saved_flags`, anti-sobrescritura por caja).

### Prod — preparación (solo lectura)

| Recurso | Valor |
|---------|--------|
| Supabase prod | **`gpvocfptmsskgfpacadl`** |
| `emit_domain_event` | **2 firmas** (text y uuid `correlation_id`) — requiere **299** |
| RPC `px_reception_prediag_readiness` / `service_order_has_operator_prediag` | **ausentes** — **300–301** pendientes |
| Últimas migraciones prod (timestamp) | hasta **`20261029053016`** (sin 299–302) |
| Vercel | **`synergycores/tc-erp`** — deploy no iniciado |
| Rama release propuesta | `main` + cherry-pick **`e0d9ffb`**, **`4b154cd`**, **`a402773`** (sin lab-gate / ONT WIP) |

### Comandos QA (sesión noche)

```powershell
npx tsx scripts/qa/incident-classify-qa-close.mts
npx tsx scripts/qa/incident-classify-concurrent-isolated.mts
npx tsx scripts/qa/incident-next-classify-api.mts
npx tsx scripts/qa/prediag-gate-smoke-isolated.mts
npx tsx scripts/qa/incident-px-two-tabs-playwright.mts   # BLOQUEADO
npx vitest run --project node --project jsdom  # subset incidente: 13/13
```

---

## A — Gate prediagnóstico → Bodega (`4b154cd`)

| Ámbito | Cambio |
|--------|--------|
| **300** | RPC `px_reception_prediag_readiness` / conteo activos; triggers `px_box_bodega_requires_prediag`, `px_equipment_promote_requires_prediag` → `PREDIAG_REQUIRED` |
| **301** | `service_order_has_operator_prediag`; trigger `series_cac_ingreso_requires_prediag` (General/Central) → `PREDIAG_REQUIRED_CAC` |
| **UI/API PX** | `applyPxPrediagFinalizeGate`, `usePxReceptionPrediagReadiness`, `GET …/prediag-readiness` |
| **CAC bodega** | `assertCacWarehousePrediagForSeries`, `warehousePrediagGate`, mensajes en `BodegaGestionV2` |

| Prueba | Resultado | Conteo / nota |
|--------|-----------|----------------|
| Vitest `pxBoxUtils` + `pxPrediagBodegaGate` + `warehousePrediagGate` | **PASS** | **9/9** |
| Smoke PG `prediag-gate-smoke-isolated.mts` (54332) | **PASS** | 5/5 pasos (PX bloquea/permite BODEGA; CAC bloquea/permite Central; RPC `missing_count=0`) |

---

## Matriz de resultados (PASS / FAIL / BLOQUEADO / PENDIENTE)

| # | Área | Prueba | Resultado | Evidencia |
|---|------|--------|-----------|-----------|
| 1 | **299** | Migración + `emit_domain_event` (sesión previa) | **PASS** | Sin regresión en esta sesión |
| 2 | **PX** | Vitest hook debounce / caja / `source` | **PASS** | **3/3** jsdom (`usePxBoxSavedPrediagFlags.test.tsx`) |
| 3 | **PX** | Endpoint `:3001` — dos clientes HTTP + `source=px_box_saved_flags` | **PASS** | tab-A **8** + tab-B **6** GET **200** (14 total); **los 14 GET del script no miden debounce** (sin hook montado) |
| 4 | **PX** | Dos pestañas reales UI con `usePxBoxSavedPrediagFlags` | **BLOQUEADO** | Playwright: login OK; guía SQL no en lista incremental → sin `PxBoxDetailView` |
| 5 | **CAC** | `POST /api/v1/backoffice/classify-equipment-batch` — persistencia | **PASS** | HTTP **200**; OS creada (`QA-NEXT-852899`) |
| 6 | **CAC** | Reintento mismo body/`correlationId` — idempotencia OS | **PASS** | OS por serial: **1 → 1** |
| 7 | **CAC** | Reintento — idempotencia eventos (pre-302) | **FAIL** (histórico) | `domain_events`: **5 → 9**; ver tabla abajo |
| 7b | **CAC** | Reintento — idempotencia eventos (post **302** / `a402773`) | **PASS** | `5 → 5`; `eventIdempotency: true`; `additionalOnRetry: []` |
| 7c | **CAC** | Dos POST concurrentes mismo lote | **PASS** | `osCount: 1`, `eventCount: 4`, HTTP 200×2 |
| 11 | **Prediag PX/CAC** | Migraciones 300–301 + smoke 54332 | **PASS** | commit **4b154cd**; vitest **9/9** |
| 8 | **CAC** | RPC directo + reintento (sesión previa) | **PASS** parcial | OS estable; eventos **2→3** |
| 9 | **Conciliación** | SQL v2 + prueba sintética aislada | **PASS** | `gapRows: 1`, `stillFlagsMissingSeries: true` |
| 10 | **Conciliación prod** | Ejecución ventana prod | **PENDIENTE** | No ejecutar sin aprobación |

---

## Eventos CAC — tipos canónicos (código)

| Origen | `event_type` | `aggregate_type` | `aggregate_id` |
|--------|----------------|------------------|----------------|
| SQL `classify_equipment_batch_tx` | `equipment.classified` | `service_order` | OS uuid |
| SQL cierre lote | `equipment.batch_classified` | `reception` | reception uuid |
| SQL `classify_equipment_batch_tx_emit_cac_events` (**303**) | `cac.series.classified` | `series` | series uuid |
| SQL helper CAC (**303**) | `cac.classify.batch_completed` | `reception` | reception uuid |
| ~~TS post-commit~~ | ~~`cac.*`~~ | — | **Eliminado** en runner (no duplicar emisión) |

Los eventos de **lote** (`equipment.batch_classified`, `cac.classify.batch_completed`) **no** sustituyen `equipment.classified` ni `cac.series.classified` por unidad (validado en script sintético).

---

## PX — sesión `:3001` (script `incident-px-two-tabs-isolated.mts`)

| Escenario | GET tab-A | GET tab-B | `source=px_box_saved_flags` | Notas |
|-----------|-----------|-----------|----------------------------|--------|
| Ráfaga misma caja BOX-1 | 8 | 6 | **14/14** | HTTP 200; último escaneo reflejado en última URL |
| Cambio BOX-A → BOX-B (tab-A) | 2 | — | **2/2** | Último id `e0000000-…00000200` (BOX-B) |

Comparativa con `31e5b402`: sin hook, ~1 GET/escaneo en UI; con `e0d9ffb` el hook acota por pestaña (**vitest ≤2 GET/tab en ráfaga &lt;520 ms**).

**Importante:** el script `incident-px-two-tabs-isolated.mts` solo cuenta GET HTTP; **no** monta `usePxBoxSavedPrediagFlags`. Los **14 GET** (8+6) **no** son evidencia de debounce en UI — queda **PENDIENTE** validación en dos pestañas de navegador reales.

---

## CAC — `POST` Next + reintento (`correlationId` `qa-next-api-1796175852899`)

| Métrica | Antes | Tras 1.er POST | Tras reintento |
|---------|-------|----------------|----------------|
| HTTP status | — | **200** | **200** |
| OS serial `QA-NEXT-852899` | 0 | **1** | **1** |
| Filas `domain_events` (corr. `qa-next-api-1796175852899%`) | 0 | **5** | **9** |

**Tras 1.er POST (orden):**

1. `equipment.batch_classified` → reception  
2. `equipment.classified` → service_order (`0ecb8380-…`)  
3. `cac.series.classified` → series (×2 series del lote)  
4. `cac.classify.batch_completed` → reception  

`correlation_id` efectivo en RPC/TS: `qa-next-api-1796175852899:u1` (sufijo por unidad en runner).

**Reintento:** mismo payload y `correlationId` → persistencia **idempotente** (misma OS `0ecb8380-eeaa-48ba-932c-8b09dfae0667`); **sin** segunda fila `equipment.classified` (reutilización SQL). Emisión TS/SQL de lote **sí** repite → **+4** filas en `domain_events`.

| Idempotencia | Resultado |
|--------------|-----------|
| **OS / clasificación persistida** | **PASS** — **1 → 1** |
| **Eventos dominio** | **FAIL** — **5 → 9** |

**Cuatro eventos duplicados en reintento** (mismo `correlation_id` `qa-next-api-1796175852899:u1`, segunda ocurrencia tras el 1.er POST):

| `event_type` | `aggregate_type` | `aggregate_id` |
|--------------|------------------|----------------|
| `equipment.batch_classified` | `reception` | `10000000-0000-4000-8000-000000000001` |
| `cac.series.classified` | `series` | `8886a598-faed-4c6f-9f20-dd74c035ccf5` |
| `cac.series.classified` | `series` | `617aac5f-825b-4d1a-8d84-17ff0228947b` |
| `cac.classify.batch_completed` | `reception` | `10000000-0000-4000-8000-000000000001` |

**No duplicado en reintento:** `equipment.classified` / `service_order` / `0ecb8380-eeaa-48ba-932c-8b09dfae0667` (permanece en **1** fila).

**Corrección aplicada (aislado + commit `a402773`):** migración **302** — dedupe previo, índice único `(event_type, aggregate_type, aggregate_id, correlation_id)`, `emit_domain_event` con `ON CONFLICT DO NOTHING`, outbox ligado por `domain_event_id`.

### CAC — post-302 (`incident-next-classify-api.mts`, corr. `qa-next-api-1796180522512`)

| Métrica | Antes | Tras 1.er POST | Tras reintento |
|---------|-------|----------------|----------------|
| OS serial `QA-NEXT-522512` | 0 | **1** | **1** |
| Filas `domain_events` (mismo prefijo corr.) | 0 | **5** | **5** |

### CAC — concurrente (`incident-classify-concurrent-isolated.mts`)

| Métrica | Valor |
|---------|-------|
| `httpA` / `httpB` | **200** / **200** |
| `osCount` | **1** |
| `eventCount` | **4** |

---

## Conciliación producción (solo lectura)

SQL v2: [`docs/audits/sql/incident-classify-reconciliation-readonly.sql`](sql/incident-classify-reconciliation-readonly.sql)

| Ventana (prod) | `gap_rows` | `missing_equipment_classified` | `missing_cac_series_classified` |
|----------------|------------|-------------------------------|--------------------------------|
| **1–2 dic 2026** (incidente) | **682** | **484** | **682** |
| 15 nov – 2 dic 2026 (ampliada) | 96 629 | 65 933 | 96 629 |

**Interpretación:** deuda histórica previa a **303** (eventos `cac.series.classified` emitidos fuera de TX). Tras promoción, nuevos lotes CAC deben cumplir canónica 5 eventos; remediación de huecos históricos **fuera de alcance** de este release (sin backfill automático).

Prueba sintética aislada (`incident-reconciliation-synthetic-isolated.mts`): **PASS**.

---

## Riesgo residual

- **303** en prod pendiente de ventana (tras **299–302**).  
- **302** + **303**: idempotencia y atomicidad CAC verificadas en aislado; conciliación prod **PENDIENTE**.  
- PX: validación UI dual-tab antes de promover release.

---

## Cierre QA funcional — release `d8ecfdc` (2 dic 2026 noche)

**Candidato limpio:** tag `release-candidate-px-cac-2026-12` · rama remota `release/incident-px-cac-2026-12` · evidencia `.tmp-qa-release-gate-d8ecfdc.json`.

| Gate | Script / artefacto | SHA que lo introduce | Re-ejecución `d8ecfdc` |
|------|-------------------|----------------------|------------------------|
| `npm run build` (`.next-isolated`, `isolated-qa`) | build | `ed7cd97`+ | **PASS** |
| PX dual-tab Playwright (matriz 6 escaneos) | `incident-px-two-tabs-playwright.mts` | **`c9ab7f4`** | **PASS** (6/6 `aligned`) |
| Historial KPI (navegador `receptor_px`) | `incident-reception-history-kpis-playwright.mts` | **`b6bdc41`** | **PASS** |
| Prediag gates PX + CAC General/Central | `prediag-gate-smoke-isolated.mts` | **`4b154cd`** (DB **300–301**) | **PASS** (6/6) |
| CAC transaccional + idempotencia | `incident-classify-qa-close.mts` | **`c79365c`** (DB **303**) | **PASS** |
| Catálogos recepción RLS/GRANT | `validate-304-catalog-rls.mts` | **`7139f57`** (DB **304**) | **PASS** |
| DB idempotencia `emit_domain_event` | migración + vitest | **`a402773`** (DB **302**) | cubierto por CAC close |
| Firma única `emit_domain_event` | migración | **`e0d9ffb` / 299** | aplicado prod |

### Veredicto: **PROMOVIDO A PRODUCCIÓN** (ventana 2 dic 2026)

| Recurso | Estado |
|---------|--------|
| **App HEAD release** | **`d8ecfdc`** |
| **Supabase prod** `gpvocfptmsskgfpacadl` | Migraciones **299–304** aplicadas (`303` registrada `20261202220248` tras aplicación directa) |
| **Vercel prod** | Deploy **`dpl_9pu9ymTfLKPyvU5jPe3Gx5wymFhj`** → `https://tc-lanb4mn32-synergycores.vercel.app` (árbol local `d8ecfdc`; prod anterior `tc-39czjlo20`, ~21d) |
| **Conciliación prod** | **EJECUTADA** (solo lectura) — ver tabla arriba |
| **PR sugerido** | `release/incident-px-cac-2026-12` → `main` |

## Dictamen final (histórico gates)

| Gate | Estado |
|------|--------|
| **299** + PostgREST | **PASS** prod |
| **300–301** prediag PX/CAC | **PASS** prod |
| PX dos pestañas Playwright | **PASS** (`c9ab7f4`) |
| CAC `incident-classify-qa-close.mts` | **PASS** (`c79365c`) |
| Historial KPI Playwright | **PASS** (`b6bdc41`) |
| Prediag smoke 6/6 | **PASS** (`4b154cd`) |
| Migración 304 validate RLS | **PASS** (`7139f57`) |
| Build release | **PASS** (`d8ecfdc`) |
| Conciliación SQL v2 (prod, ventana incidente) | **EJECUTADA** (682 huecos documentados) |

---

## Cierre migración **304** — catálogos recepción (aislado)

| Ítem | Valor |
|------|--------|
| **SHA** | **`7139f57`** — `fix(db): GRANT catálogos recepción en authenticated (304)` |
| Archivo | `supabase/migrations/304_reception_catalog_grants_authenticated.sql` |
| Prueba | `scripts/qa/validate-304-catalog-rls.mts` → **PASS** (`.tmp-validate-304-catalog.json`) |

| Rol | `logistics_carriers` | `px_providers` |
|-----|---------------------|----------------|
| `anon` | **42501**, 0 filas | **42501**, 0 filas |
| `receptor_px` | SELECT (**5** filas) | SELECT (**4** filas) |
| INSERT probe | carriers **OK** (RLS `auth.uid()`) | **DENIED** (RLS admin/supervisor) |

---

## PX tras «Continuar» — causa y corrección (2 dic 2026)

| Evidencia | Hallazgo |
|-----------|----------|
| Snapshot HTTP 200 con 2 cajas + `sessionStorage` con `receptionId` | API correcta; UI sin cajas (h4 vacíos) |
| `GET /api/v1/session/actor` 200 con `userId` | Auth por cookie OK en Playwright (sin volcar tokens) |
| TanStack cache-only + `setQueryData` tras RESUME | Vista operacional no re-renderizaba → dashboard vacío |

**Correcciones aplicadas (local, sin push):**

1. `pxReceptionSessionStore.switchReception` — no fijar `receptionId` hasta `resume` exitoso.
2. `usePxReceptionSnapshotQuery` — `useSyncExternalStore` sobre query cache (suscribe `setQueryData`).
3. `PxReceptionTab` — `await` en «Continuar» + loading; prefetch `ensureOperatorId`.
4. `PxDashboardView` — `data-px-box-code` en cards; Playwright usa botón «Iniciar captura» + diagnóstico JSON al fallar.

**Playwright PASS:** `.tmp-incident-px-playwright-evidence.json` (`pass: true`, `scanMatrix` 6× `aligned: true`).

---

## Hydration (SSR vs overlay)

| Comprobación | Resultado |
|--------------|-----------|
| Playwright Chromium (sin overlay IDE) | Sin atributos `data-cursor-ref`; flujo PX POST-Continuar hidrata cajas tras fix cache |
| Diff ruido `data-cursor-ref` en HTML | **Overlay Cursor IDE**, no markup TC-ERP |
| `ErpSidebarBrand` / login con `useTheme()` | Riesgo residual de mismatch tema; **no** reproducción en corrida Playwright aislada |

---

## Historial KPI — UI + navegador (`c9ab7f4`)

| Comprobación | Resultado |
|--------------|-----------|
| Usuario | `qa-px-login-a@isolated.test` · rol `receptor_px` (cookies SSR + `Authorization` en fetch) |
| UI | `/recepcion` → pestaña **Historial** → tarjetas KPI visibles |
| `GET /api/recepcion/history/kpis` | **HTTP 200** · `success: true` · `data.guiasHoy=1`, `equiposHoy=0`, `enEspera=0` |
| Render UI | **Guías Hoy / Equipos Hoy / En Espera** = mismos valores que API |
| «No autenticado» / redirect login | **No** (`finalPath: /recepcion`) |
| Auth petición KPI | `Authorization` presente · cookie `document.cookie` con prefijo `sb-` · sin volcar secretos |
| Script | `scripts/qa/incident-reception-history-kpis-playwright.mts` → **PASS** (`.tmp-incident-reception-history-kpis-playwright.json`) |

**Código:** `HistoryTab` usa respuesta API siempre que `fetchReceptionHistoryKpis` resuelve (sin descartar KPI en cero); `receptionReadsApi` con `readApiJson`.

---

## Prediag gates — `prediag-gate-smoke-isolated.mts` (6/6)

El script cubre **PX bodega**, **CAC Central desde Bodega General** (`RECEPCIONADO_BODEGA_GENERAL`), **CAC Central desde `in_validation`**, y **RPC** `px_reception_prediag_readiness` — no solo `missing_count=0`.

| # | Caso | Esperado | Resultado |
|---|------|----------|-----------|
| 1 | PX prep `BODEGA_CENTRAL` sin prediag eq2 | `PREDIAG_REQUIRED` | **PASS** |
| 2 | PX prep `BODEGA_CENTRAL` con ambos prediag | `rack_location=BODEGA_CENTRAL` | **PASS** |
| 3 | CAC Central **desde General** sin prediag OS | `PREDIAG_REQUIRED_CAC` | **PASS** |
| 4 | CAC Central desde `in_validation` sin prediag | `PREDIAG_REQUIRED_CAC` | **PASS** |
| 5 | CAC Central con prediag | `in_central_warehouse` | **PASS** |
| 6 | RPC readiness tras completar | `missing_count=0` | **PASS** |

**CAC transaccional (303):** **PASS** en aislado (`c79365c`). **Prod:** aplicar **299→304** en ventana + conciliación SQL v2 **PENDIENTE**.

---

## Anexo — verificación firma `emit_domain_event` (aislado)

```sql
SELECT proname, pg_get_function_identity_arguments(oid) AS args
FROM pg_proc
JOIN pg_namespace n ON n.oid = pronamespace
WHERE n.nspname = 'public' AND proname = 'emit_domain_event';
```