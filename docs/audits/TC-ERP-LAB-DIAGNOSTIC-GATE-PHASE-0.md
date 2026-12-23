# TC-ERP ↔ TC-LAB — Fase 0 (auditoría) + diseño técnico

**Estado:** ENTREGA PARA APROBACIÓN · **Sin implementación en producción**  
**Fecha:** 2026-11-29  
**Dictamen integración diagnóstico:** **BLOCKED** (0/14 ítems de aceptación cumplidos en código actual)  
**Alcance Fase 0:** código y migraciones en repo; esquema `ont_runs` en Supabase no versionado aquí (validación SQL en entorno aislado/prod bajo gate).

---

## 1. Resumen ejecutivo

| Tema | Hallazgo |
| :--- | :--- |
| Contrato de negocio acordado | **Evaluación lab** (PASS o FAIL) obligatoria **antes** de completar **cualquier** diagnóstico inicial; **certificación PASS** vigente post-tratamiento para QC `listo` y despacho (diseño, no activar en v1). |
| Estado actual | TC-LAB y TC-ERP operan en **paralelo**: `ont_runs` se consume en reportes/PDF; **no** hay gate en taller ni en `workshop_operate_batch_tx`. |
| Autoridad transaccional taller | `POST /api/v1/workshop/operate-batch` → `operateWorkshopSeriesBatch` → RPC **`workshop_operate_batch_tx`** (migración `289`, marcada DRAFT). |
| Riesgo crítico previo a implementar | **`pickPreferredOntRun`** prioriza PASS sobre FAIL más reciente — **inadecuado** como SSOT de “última evaluación” para diagnóstico. |
| Próximo paso autorizado | Aprobar este documento → Fase 1 UI + API consulta → Fase 2 gate SQL/RPC `INITIAL_DIAGNOSTIC`. |

---

## 2. Contrato de integración (SSOT de negocio)

### 2.1 Dos conceptos en un mismo motor

| | Evaluación inicial | Certificación final |
| :--- | :--- | :--- |
| Origen | TC-LAB `ont_runs` | TC-LAB `ont_runs` |
| Resultado aceptado | **PASS o FAIL** | **PASS** |
| Propósito | Evidencia antes del diagnóstico | Funcionamiento post-intervención |
| Momento | Antes del diagnóstico | Después de reparación/reacondicionado |
| Obligatoriedad (propuesta) | **Todo** `DIAGNÓSTICO INICIAL COMPLETADO` | QC `listo` + despacho |
| Identificación | DUT / serial (S1–S4/MAC) | DUT + ciclo / OS |

Una corrida **FAIL** es evaluación técnica **válida** para diagnóstico; **no** es certificación de salida.

### 2.2 Gates

**Gate 01 — Diagnóstico inicial (`INITIAL_DIAGNOSTIC`)**

| Condición corrida | Acción |
| :--- | :--- |
| PASS | Permitir completar diagnóstico |
| FAIL | Permitir completar diagnóstico |
| Sin corrida / MISSING | Bloquear |
| NOT_RUN | Bloquear |
| Abortada / incompleta | Bloquear |
| Otro DUT | Bloquear |
| Ciclo anterior (política vigencia) | Bloquear cuando política esté definida |
| Error comunicación | Bloquear + reintentar |

Aplica a **todos** los destinos respetando `cat_diagnostics.allowed_outcomes` (sin inferir destino desde el veredicto lab).

**Gate 02 — QC (`QUALITY_CONTROL`)** — diseñar, no activar en v1  
PASS vigente **posterior** a la última intervención técnica registrada.

**Gate 03 — Despacho (`DISPATCH`)** — diseñar, no activar en v1  
PASS vigente + QC aprobado + SAP (cuando aplique) + reglas despacho existentes. SAP **no** sustituye certificación lab.

### 2.3 Contrato TypeScript (propuesto)

```typescript
type LabGate = 'INITIAL_DIAGNOSTIC' | 'QUALITY_CONTROL' | 'DISPATCH';

type LabRunState =
  | 'PASS'
  | 'FAIL'
  | 'MISSING'
  | 'INCOMPLETE'
  | 'ABORTED'
  | 'NOT_RUN'
  | 'STALE'
  | 'INVALID';

interface LabValidationResult {
  allowed: boolean;
  gate: LabGate;
  state: LabRunState;
  seriesId: string;
  serial: string;
  runId?: string;
  serviceOrderId?: string;
  recordedAt?: string;
  completedAt?: string;
  profile?: string;
  reasonCode?: string;
  message?: string;
}
```

**Regla de autoridad:** misma política en UI, API de consulta y RPC (sin tercera copia en el cliente).

---

## 3. Auditoría del estado actual

### 3.1 Tabla `ont_runs` (Supabase)

| Aspecto | Evidencia en repo |
| :--- | :--- |
| DDL / RLS | **No** hay migración en `supabase/migrations/` que defina `ont_runs`. |
| Lectura ERP | `listOntRuns`, `listOntRunsAll`, `fetchOntRunByRunId`, `mapOntRunRow`. |
| Columnas usadas | `run_id`, `verdict`, `serial`, `mac`, `station`, `recorded_at`, `report_json`, métricas planas (`device_type`, óptica, Wi‑Fi, …). |
| Escritura ERP | **Ninguna** — certificador lab inserta/sync (ver CHG-017, LAB-005). |
| Diagnóstico calidad | `assessOntRunReportQuality` → `labComplete`, hints por payload mínimo/abortado. |
| Veredictos en código | `NOT_RUN`, `PASS`, `FAIL` (`ontRunVerdict.ts`); ABORTED no es enum formal — inferir por payload/veredicto. |
| `certificate_sheet.approved` | Usado en **impresión/UI** (`enrichCertificateSheetForPrint`) — **no** validar semántica como gate hasta auditar en prod. |
| Fecha ejecución | SSOT columna **`recorded_at`**; no hay `completedAt` en dominio TS — revisar `report_json` en SQL Fase 0. |

**Script operativo:** `supabase/scripts/diagnose_ont_runs_lab_stations.sql`.

### 3.2 Resolución de seriales y DUT

| Mecanismo | Ubicación | Notas |
| :--- | :--- | :--- |
| Series taller S1–S4 | `workshopTasksService` (`serial_number`, `s2`, `s3`, `s4`) | Mapa SN → `series.id`. |
| Normalización SAP/ERP | `normalizeSerial` | Excel, match SAP, inserts. |
| Normalización listado lab | `normalizeOntRunSerial` | No idéntica a `normalizeSerial` — **unificar en política lab** (`normalizeLabLookupToken`). |
| Hermanas OS | `expandSeriesIdsToEquipmentSiblings` | Expande pipeline por `service_order_id`. |
| Consulta lab por SN | `applyOntRunFilters` (`q` → `serial.ilike`, `mac.ilike`) | **No** existe `fetchOntRunsByEquipmentId` ni endpoint dedicado taller. |
| Dedupe sync | `pickPreferredOntRun` / `ontRunListKey` | Prioriza **PASS** (+100) vs FAIL (+60) — ver §3.5. |

### 3.3 Taller — completar diagnóstico

| Punto | Estado |
| :--- | :--- |
| UI | `OperationDrawer.tsx` (pestaña diagnóstico): prediagnóstico backoffice, catálogo, destinos — **sin** bloque TC-LAB. |
| API | `POST /api/v1/workshop/operate-batch` → `operateWorkshopSeriesBatch`. |
| Pre-validación Node | `workshopStagePrerequisites`, `assertWorkshopDiagnosticOutcomeAllowed`, `assertWorkshopRepairsMatchDiagnostics`. |
| RPC | `workshop_operate_batch_tx`: G1 `allowed_outcomes`, lock series, audit en `erp_audit_logs` — **sin** lectura `ont_runs`. |
| Rutas bypass diagnóstico | No se encontró otro camino que ejecute `DIAGNÓSTICO INICIAL COMPLETADO` fuera de `operate-batch` + RPC en `src/`. |
| Ciclo ingreso | `series.ingress_count` visible en UI — **candidato** para vigencia por ciclo (pendiente regla de negocio). |

### 3.4 QC y despacho

| Punto | Estado |
| :--- | :--- |
| QC | Misma RPC con `CONTROL DE CALIDAD COMPLETADO` — sin PASS lab. |
| Despacho | `sapValidationReader` / G985 — **sin** gate `ont_runs`. |
| Documentación | `docs/TC_ERP_Mapeo_Operativo_para_Manuales.md`: lab en paralelo, no bloquea despacho hoy. |

### 3.5 `pickPreferredOntRun` — no reutilizar para gates

```12:36:src/modules/ont-runs/domain/ontRunVerdict.ts
export function ontRunRowPriority(run: OntRun): number {
  let score = 0;
  const v = normalizeOntRunVerdict(run.verdict);
  if (v === 'PASS') score += 100;
  else if (v === 'FAIL') score += 60;
  // ...
}
```

**Uso correcto hoy:** deduplicar filas duplicadas de sync (elegir payload más útil).  
**Uso propuesto gates:** `pickLabRunForGate(gate, candidates)` — orden principal **`recorded_at` DESC**; para `INITIAL_DIAGNOSTIC` aceptar última corrida **completa** con PASS/FAIL; para `QUALITY_CONTROL`/`DISPATCH` exigir PASS y ventana post-intervención.

### 3.6 Clasificación corrida → `LabRunState` (propuesta)

| Señal | Estado |
| :--- | :--- |
| Sin filas para aliases del DUT | `MISSING` |
| `verdict` NOT_RUN / equivalente | `NOT_RUN` |
| `verdict` PASS | `PASS` (si corrida completa) |
| `verdict` FAIL | `FAIL` (si corrida completa) |
| `verdict` PASS/FAIL pero `!labComplete` (o stub CHG-017) | `INCOMPLETE` |
| Payload mínimo + hint aborto | `ABORTED` (heurística alineada a CHG-017) |
| Serial en corrida ∉ aliases del equipo | `INVALID` |
| Corrida anterior a límite ciclo/OS | `STALE` (cuando política activa) |

Corrida **completa** para gate diagnóstico: mínimo `verdict ∈ {PASS,FAIL}` + serial presente + criterio operativo acordado (p. ej. `report_json` no null y no NOT_RUN); endurecer con `labComplete` solo si negocio exige certificado impreso completo para **habilitar** diagnóstico (decisión pendiente — recomendación: **no** exigir `labComplete` para Gate 01, solo integridad mínima anti-stub).

---

## 4. Matriz de brechas

| # | Requisito | Actual | Brecha | Fase |
| :---: | :--- | :--- | :--- | :---: |
| B1 | Corrida válida PASS/FAIL antes de diagnóstico | Libre | Sin consulta ni bloqueo | 1–2 |
| B2 | Bloqueo sin corrida / NOT_RUN / incompleta | Libre | Sin política | 2 |
| B3 | Misma regla UI y RPC | Solo catálogo en RPC | Divergencia | 2 |
| B4 | Registrar `run_id` en auditoría | Audit sin lab | Campo ausente | 2 |
| B5 | Resolver hermanas S1–S4 ↔ `ont_runs.serial` | Parcial (ilike en reportes) | Falta módulo unificado | 1 |
| B6 | PASS post-tratamiento en QC | No | Gate ausente | 3 |
| B7 | PASS + QC + SAP en despacho | Solo SAP | Gate lab ausente | 4 |
| B8 | Sin `pickPreferredOntRun` en autoridad | Riesgo si se reusa | Nueva función | 1 |
| B9 | Vigencia por ciclo / OS | `ingress_count` en UI only | Política + SQL | 2+ |
| B10 | Plan equipos sin histórico `ont_runs` | N/A | Transición operativa | 0.1 negocio |
| B11 | Esquema `ont_runs` en repo | Ausente | Handoff SQL + RLS | 0 |
| B12 | Endpoint consulta desde taller | Solo list global | `GET .../lab-gate` o by-series | 1 |

---

## 5. Diseño técnico (aprobación previa a código)

### 5.1 Módulo `src/modules/lab-certification/`

```text
src/modules/lab-certification/
├── domain/
│   ├── lab-certification.types.ts      # LabGate, LabRunState, LabValidationResult
│   ├── lab-certification.policy.ts     # validateLabGate (puras, testeables)
│   └── pickLabRunForGate.ts            # recorded_at DESC; sin sesgo PASS
├── application/
│   ├── resolveLabRun.ts                # orquesta repo + aliases
│   └── validateLabGate.ts              # gate + mensajes operativos
├── infrastructure/
│   └── ontRunsRepository.ts            # query por aliases, dedupe por run_id
├── components/
│   └── LabCertificationStatus.tsx      # banner diagnóstico (OperationDrawer)
└── tests/
    ├── lab-certification.policy.test.ts
    └── pickLabRunForGate.test.ts
```

Duplicar cambios en `web/src` según convención del monorepo.

### 5.2 API

| Ruta | Propósito |
| :--- | :--- |
| `GET /api/v1/workshop/lab-certification?seriesId=` | Consulta gate `INITIAL_DIAGNOSTIC` para UI (refresh manual). |
| (interno) | `validateLabGate` invocado desde `operateWorkshopSeriesBatch` antes del RPC en Fase 2 opcional fail-fast — **definitivo en SQL**. |

### 5.3 SQL (migración nueva, no destructiva)

**Nombre sugerido:** `3XX_validate_lab_gate.sql` + patch `workshop_operate_batch_tx`.

1. Función `resolve_lab_run_for_series(p_series_id uuid, p_gate text)`  
   - Lee aliases desde `series`.  
   - Busca en `ont_runs` por `upper(trim(serial))` / mac (según política).  
   - Clasifica estado (paridad con TS vía tests).  

2. Función `validate_lab_gate_batch(p_series_ids uuid[], p_gate text)`  
   - Una validación por serie expandida (alineado a hermanas si política = por equipo físico, no por fila S2).  

3. En `workshop_operate_batch_tx`, antes de `UPDATE series`:  
   - Si `v_action = 'DIAGNÓSTICO INICIAL COMPLETADO'` → `PERFORM validate_lab_gate_batch(..., 'INITIAL_DIAGNOSTIC')`.  
   - QC/Dispatch: comentario + `RAISE` deshabilitado hasta feature flag.  

4. Auditoría: en `new_values` de `erp_audit_logs` agregar `lab_run_id`, `lab_run_verdict`, `lab_gate`.

**Grants:** `ont_runs` SELECT para rol usado por RPC (SECURITY DEFINER con `search_path` controlado).

### 5.4 UI (Fase 1)

Integrar en `OperationDrawer.tsx` junto al bloque de serie/OS (después de captura):

- Estado: PASS / FAIL / SIN REGISTRO / INCOMPLETA / …  
- `run_id`, `recorded_at`, estación, perfil (`assessOntRunReportQuality.profile`).  
- Enlace a `/reportes/ont-runs` (query `q=serial` o deep link por `run_id`).  
- Botón “Actualizar consulta”.  
- Deshabilitar “Guardar diagnóstico” cuando `!allowed` (mismo resultado que RPC).  
- Mensaje: *No se encontró una corrida válida de TC-LAB para este DUT…*

### 5.5 Decisions pendientes (validación negocio)

| Decisión | Recomendación documento usuario |
| :--- | :--- |
| ¿PASS solo para diagnóstico? | **No** — PASS o FAIL. |
| ¿Vincular corrida a OS/ciclo? | **Sí** — priorizar vigencia por `ingress_count` / OS. |
| ¿Ventana 90 días? | **No** inicialmente. |
| ¿Histórico sin `ont_runs`? | Nueva corrida antes de diagnosticar + plan transición. |
| ¿Exigir `labComplete` en Gate 01? | **Por confirmar** — default técnico: integridad mínima, no PDF completo. |

---

## 6. Archivos y funciones afectados (implementación futura)

| Área | Archivos |
| :--- | :--- |
| Nuevo | `src/modules/lab-certification/**`, `src/app/api/v1/workshop/lab-certification/route.ts` |
| Taller UI | `src/app/(erp)/produccion/taller/components/OperationDrawer.tsx`, posible hook en `page.tsx` |
| Operación | `src/modules/workshop/server/workshopOperateService.ts`, `operate-batch/route.ts` |
| SQL | `supabase/migrations/289_workshop_operate_batch_tx.sql` (o sucesora), nueva `3XX_validate_lab_gate.sql` |
| Tests | `workshopOperateBatchTx.pg.test.ts`, nuevos unit policy, gate script aislado |
| Lab lectura | `ontRunsRepository` puede reutilizar `applyOntRunFilters` / query directa |
| Reportes | Sin cambio obligatorio Fase 1–2 |

**No modificar** certificador TC-LAB desde este repo sin handoff explícito.

---

## 7. Plan de pruebas (pre-merge)

| Capa | Casos |
| :--- | :--- |
| Unit | `validateLabGate`: PASS/FAIL allow; MISSING/NOT_RUN/INCOMPLETE block; INVALID DUT; STALE mock. |
| Unit | `pickLabRunForGate`: FAIL más reciente gana sobre PASS viejo. |
| Integración API | `lab-certification?seriesId=` con mock Supabase. |
| PG aislado | Extender `workshopOperateBatchTx.pg.test.ts`: diagnóstico sin fila `ont_runs` → `P0001`; con PASS/FAIL → éxito; lote mixto → atómico fail. |
| E2E (manual) | Escanear SN en taller → banner → completar diagnóstico solo con corrida. |
| Seguridad | JWT taller sin bypass PostgREST directo a `series`; RPC rechaza `service_role`. |
| Regresión | `cat_diagnostics.allowed_outcomes` intacto; hermanas OS siguen expandiendo. |

---

## 8. Gate de aceptación técnica (14 ítems)

| # | Criterio | Estado actual |
| :---: | :--- | :---: |
| 1 | PASS permite completar diagnóstico | ☐ |
| 2 | FAIL permite completar diagnóstico | ☐ |
| 3 | Sin corrida bloquea | ☐ |
| 4 | NOT_RUN y ABORTED bloquean | ☐ |
| 5 | Corrida incompleta no habilita | ☐ |
| 6 | No aceptar corrida de otro DUT | ☐ |
| 7 | Hermanas resuelven al mismo equipo | ☐ |
| 8 | Vigencia por ciclo según política | ☐ |
| 9 | RPC impide evadir UI | ☐ |
| 10 | Lotes validan cada DUT | ☐ |
| 11 | Atomicidad operaciones masivas | ☐ (hoy sí en 289, sin lab) |
| 12 | `run_id` en auditoría | ☐ |
| 13 | Destinos `cat_diagnostics` conservados | ☐ (hoy sí, sin lab) |
| 14 | Sin regresiones taller | ☐ |

**Progreso:** 0/14 (0%) — ítems 11 y 13 parcialmente cubiertos por 289 **sin** lab.

---

## 9. Fase 0 — acciones obligatorias antes de Fase 1 (checklist operativo)

Ejecutar en **Supabase aislado o prod con gate** (no desde ERP):

- [ ] Exportar DDL + RLS + grants de `ont_runs`.  
- [ ] Distribución real de `verdict` (incl. variantes mayúsculas).  
- [ ] % corridas con `serial` vacío vs `report_json.dut.serial`.  
- [ ] Correlación `ont_runs.serial` vs `series.serial_number|s2|s3|s4` (muestra 500 OS activas).  
- [ ] Campos de fecha en `report_json` (si existen) vs `recorded_at`.  
- [ ] Semántica estable de `certificate_sheet.approved`.  
- [ ] Confirmar migración **289** aplicada en entorno objetivo.  
- [ ] Volumen de equipos en taller sin ninguna fila `ont_runs` (transición).

---

## 10. Restricciones (recordatorio)

- Un solo motor de política.  
- Sin migraciones destructivas.  
- Sin despliegue productivo sin aprobación.  
- Sin overrides administrativos sin política.  
- Pruebas solo en entorno aislado.

---

## 11. Aprobación solicitada

Antes de **Fase 1** (UI + consulta) y **Fase 2** (RPC):

1. Confirmar contrato §2 (PASS/FAIL en diagnóstico).  
2. Confirmar criterio “corrida completa” mínima vs `labComplete` (§3.6).  
3. Confirmar vínculo vigencia: `ingress_count` / OS / timestamp intervención.  
4. Aprobar ubicación SQL (`validate_lab_gate` + extensión 289).  
5. Plan transición equipos sin histórico lab.

**Firma / ticket:** _pendiente_