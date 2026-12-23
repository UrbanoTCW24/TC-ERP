# TC-ERP ↔ TC-LAB — Fase 1.1 (consolidación)

**Fecha:** 2026-11-29  
**Dictamen Fase 1.1:** **PASS** (consolidación técnica + seguridad endurecida + lote informativo).  
**Dictamen producción / Gate 01 transaccional / Fase 2:** **BLOCKED**.  
**Seguimiento:** [`TC-ERP-LAB-DIAGNOSTIC-GATE-PHASE-1.2.md`](./TC-ERP-LAB-DIAGNOSTIC-GATE-PHASE-1.2.md) (reconciliación RPC y validación integral).  
**Corte temporal (no retroactividad):** [`TC-ERP-LAB-DIAGNOSTIC-GATE-PHASE-1.3.md`](./TC-ERP-LAB-DIAGNOSTIC-GATE-PHASE-1.3.md).

---

## 1. SHA commit Fase 1 (autorizado)

Rama: `audit/architecture-integrity-2026-10-29`.

| Campo | Valor |
| :--- | :--- |
| Mensaje | `feat(lab-certification): add read-only diagnostic lab validation` |
| SHA | `802b5cf63507522536ebea3f443db629fd1482c4` |
| Push / deploy | **No** |

### Archivos incluidos en el commit exclusivo

- `docs/audits/TC-ERP-LAB-DIAGNOSTIC-GATE-PHASE-0.md`
- `docs/audits/TC-ERP-LAB-DIAGNOSTIC-GATE-PHASE-1.md`
- `docs/audits/TC-ERP-LAB-DIAGNOSTIC-GATE-PHASE-1.1.md`
- `src/modules/lab-certification/**`
- `src/app/api/v1/workshop/lab-certification/**`
- `src/app/(erp)/produccion/taller/components/OperationDrawer.tsx` (solo integración lab)

**Excluido explícitamente:** ont-runs PDF, workshop RPC 289, SAP, observability, `web/`, migraciones, credenciales.

---

## 2. Divergencia RPC — hallazgo crítico

| Entorno | Función de operación taller | Presente |
| :--- | :--- | :--- |
| **Repo `src`** | `workshop_operate_batch_tx` (migración **289**) | Archivo SQL ~17 KB, firma corta, `p_diagnostics text[]`, JWT usuario, rechaza `service_role` |
| **Repo `web/`** | `workshop_operate_series_batch_tx` (migración **279**) | Alineado con prod histórico |
| **Prod `gpvocfptmsskgfpacadl`** | `workshop_operate_series_batch_tx` | **Sí** — `SECURITY DEFINER`, `def_len` ≈ 9929, `md5(def)` = `61b48de278de9352c3b2de8c56a7abf5` |
| **Prod** | `workshop_operate_batch_tx` (289) | **No** |
| **Aislado** | 289 (según docs gate Fase 1) | En ramas `.supabase-isolated-work` / tests PG |

### Comparación de firmas

**Prod efectivo**

```text
workshop_operate_series_batch_tx(
  p_series_ids uuid[],
  p_action_name text,
  p_result text,
  p_notes text,
  p_selected_ids uuid[],
  p_actor_id uuid,
  p_actor_role text,
  p_actor_name text,
  p_idempotency_key text
) → jsonb
```

**Repo 289 (no desplegado)**

```text
workshop_operate_batch_tx(
  p_series_ids uuid[],
  p_action_name text,
  p_result text,
  p_notes text,
  p_diagnostics text[],
  p_operator_id uuid,
  p_operator_name text,
  p_idempotency_key uuid
) → jsonb
```

### Permisos prod

- `workshop_operate_series_batch_tx`: ACL efectivo **`service_role` + postgres** (no `authenticated` en muestra leída).
- Implicación: el camino `src/operateWorkshopSeriesBatch` que invoca **`workshop_operate_batch_tx` con JWT usuario** no coincide con prod ni con `web/` (que aún referencia `workshop_operate_series_batch_tx` vía admin).

**Riesgo:** implementar Gate 01 sobre 289 sin converger prod/279 → **doble autoridad** y fallos en runtime.

**Recomendación Fase 2:** decisión arquitectónica única — (A) promover 289 a prod con parity test, o (B) extender 279 con gate lab; **no** activar gate hasta alinear nombre, grants y cliente.

---

## 3. Seguridad `GET/POST lab-certification`

| Control | GET `?seriesId=` | POST `/batch` |
| :--- | :--- | :--- |
| `requireApiUser` (JWT) | Sí | Sí |
| `userHasAnyOperationalRole` (ROLES_TALLER) | Sí | Sí |
| `userCanAccessWorkshopTab('diagnostico','view')` | Sí (1.1) | Sí (1.1) |
| Alcance activo | `assertSeriesIdsInWorkshopScope` — serie debe estar en pipeline taller | Idem por lote |
| Manipulación `seriesId` | 404 `SERIES_OUT_OF_SCOPE` si fuera de pipeline / inexistente | 404 + lista `missing` parcial |
| Lectura `ont_runs` | `getSupabaseServerClient()` (**service_role**) — RLS `ont_runs` con 0 políticas no aplica al server | Idem, **1 consulta** por aliases |
| Multi-cliente | Instancia ERP single-tenant operativa; aislamiento = no exponer series fuera de pipeline taller | Idem |
| Datos sensibles | Solo metadatos de corrida ya visibles en módulo reportes; sin passwords en respuesta | Resumen agregado + mismos campos por equipo |

### Pruebas de autorización (unit)

| Caso | Evidencia |
| :--- | :--- |
| Serie fuera de pipeline | `assertWorkshopSeriesScope.test.ts` |
| Política futura UNKNOWN/STALE bloquea | `labCertificationPolicyPhase2.test.ts` |
| Rol / tab (integración) | Pendiente E2E con JWT real en staging; diseño 403 documentado en rutas |

### Negativo manual sugerido (no ejecutado en prod)

1. Usuario sin rol taller → 403.  
2. Usuario sin tab diagnóstico → 403.  
3. `seriesId` UUID válido pero serie archivada → 404.  
4. Lote con mezcla válida/inválida → 404 (fail-closed del lote).

---

## 4. Matriz de pruebas (Fase 1 + 1.1)

```bash
npm run test:unit -- src/modules/lab-certification
```

**Resultado:** **22/22 PASS**.

| # | Escenario | Evidencia |
| :---: | :--- | :--- |
| 1 | PASS válida | `labRunValidity.test.ts` |
| 2 | FAIL válida | idem |
| 3 | FAIL condición técnica DUT | `validateLabGateBatch.test.ts` (flows + rows, sin labComplete) |
| 4 | Sin corrida | `labRunValidity` MISSING |
| 5 | Abortada | SKIPPED / INCONCLUSIVE → ABORTED |
| 6 | NOT_RUN | unit |
| 7 | Stub | INCOMPLETE |
| 8 | Otro DUT | INVALID |
| 9 | Ciclo anterior | `pickLabRunForGate` STALE |
| 10 | FAIL reciente vs PASS viejo | `pickLabRunForGate.test.ts` |
| 11 | Seriales hermanos | `equipmentSerialAliases.test.ts` + dedupe OS |
| 12 | Error comunicación | API `LAB_QUERY_FAILED` en `validateLabGateForSeries` |
| 13 | Cambio consecutivo serials | `OperationDrawer` `useEffect` + `cancelled` flag (revisión código) |
| 14 | Acceso cruzado | `assertWorkshopSeriesScope` |
| 15 | Sin regresión diagnóstico | Sin cambio `operate-batch` en commit |
| — | Lote resumen | `validateLabGateBatch` + UI `LabCertificationBatchStatus` |
| — | Política Fase 2 oracle | `labCertificationPolicyPhase2.test.ts` |

**No cubierto aún:** E2E Playwright / screenshot; integración HTTP con Supabase mock completo del route handler.

---

## 5. UI individual y masiva

| Modo | Componente | Comportamiento |
| :--- | :--- | :--- |
| Individual | `LabCertificationStatus` | GET al abrir diagnóstico |
| Masivo | `LabCertificationBatchStatus` | POST `/lab-certification/batch` — KPIs PASS/FAIL/MISSING/STALE/UNKNOWN/INVALID |
| Bloqueo | Ninguno | Texto “informativo” |

---

## 6. Impacto UNKNOWN (proyección Gate 02)

Consulta prod (solo lectura):

| Métrica | Valor |
| :--- | ---: |
| Series `in_workshop` | 4306 |
| `in_workshop` con `ingress_count > 1` | 0 |

Con el modelo actual, **UNKNOWN por reingreso en diagnóstico es bajo**; el riesgo principal es **MISSING** (sin `ont_runs` en ciclo) y **STALE** (corrida previa al `INGRESO A TALLER`).

**Política Fase 2 (diseño):**

| Estado / vigencia | Gate 01 transaccional |
| :--- | :--- |
| PASS + OK | Permitir |
| FAIL + OK | Permitir |
| UNKNOWN | **Bloquear** |
| STALE | **Bloquear** |
| MISSING | **Bloquear** |
| INVALID | **Bloquear** |

Cuantificación fina de MISSING requiere job offline (join series ↔ ont_runs) — fuera del alcance 1.1, recomendado antes de Fase 2.

---

## 7. Rendimiento lote

Diseño:

- 1× `series` `.in(id)`  
- 1× `ont_runs` con OR de aliases (chunk interno ≤ 8 alias × 2 campos)  
- N× `resolveIngressCycleStart` por equipo (hasta 25) — **mejora futura:** batch audit/movements  

Respuesta incluye `durationMs` y `queries`.

---

## 8. Regresión

- `operate-batch`, `workshop_operate_batch_tx` **sin cambios** en commit.  
- Drawer: solo añade paneles lab; no altera condiciones `disabled` del botón guardar.

---

## 9. Dictamen final

| Ámbito | Dictamen |
| :--- | :--- |
| Fase 1.1 entrega | **PASS** |
| Producción | **BLOCKED** |
| Fase 2 / Gate 01 RPC | **BLOCKED** (divergencia 279 vs 289 sin resolver) |

**Stop:** presentar a revisión independiente antes de cualquier Fase 2.