# Cierre formal — Incidentes producción P0 (diciembre 2026)

| Campo | Valor |
|-------|--------|
| **Dictamen** | `TC_ERP_PRODUCTION_INCIDENTS_RESOLVED` |
| **Fecha cierre** | 2026-12-28 |
| **Base repo** | `develop` @ `99a36173` (migraciones **349**, **350**, **351** preservadas en `supabase/migrations/`) |
| **Ventana estabilización** | **5 días hábiles** desde 2026-12-28 → **2027-01-02** (sin SQL prod, sin redeploy, sin RECOVERY nueva salvo P0) |

## P0-01 — Taller / Control de Calidad

| | |
|---|---|
| **Estado** | **CERRADO** |
| **Migración** | `349_hotfix_p0_01_restore_qc_listo_prediag_trigger.sql` |
| **Evidencia** | Trigger sin `in_validation` en guard; Taller / QC / Equipo listo operativos en prod |
| **Rollback documentado** | `docs/incidents/PRODUCTION-HOTFIX-2026-12.md` |

## P0-02 — KPI / `kpi_event_ledger`

| | |
|---|---|
| **Estado** | **CERRADO** (sync en línea) |
| **Migración** | `350_hotfix_p0_02_kpi_event_ledger_composite_pk.sql` |
| **Evidencia** | HTTP 201; 0 grupos duplicados en PK compuesta; sin 42P10 post-fix |

## P0-03 — Recepción CAC / classify

| | |
|---|---|
| **Estado** | **CERRADO** (funcional) |
| **Migración** | `351_hotfix_p0_03_restore_cac_classify_318_perf.sql` |
| **Evidencia** | Guía `420963771-1`: clasificación exitosa; OS `TC-105791`–`TC-105795` + bandeja |

## Observaciones pendientes (seguimiento — no bloquean cierre)

Durante la ventana de estabilización solo **lectura** y monitoreo; **no** SQL productivo ni redeploy.

| ID | Tema | Acción permitida |
|----|------|------------------|
| OBS-01 | **Rendimiento CAC** | Medir latencia por lote (ej. ~102 s); continuar clasificación por lotes en UI |
| OBS-02 | **Conciliación histórica KPI** | Dejar avanzar cursor cron (~17.9k eventos); verificar paridad audit → ledger por muestra |
| OBS-03 | **23505 / dedup KPI** | Revisar logs 23505 previos al ciculo exitoso; descartar omisión de métricas distintas por clave compuesta |
| OBS-04 | **G985 series contradictorias** | Validación de reglas existente; no relajar validación ni DML arbitrario |

## Prohibido hasta fin de estabilización (salvo nuevo P0 acordado)

- SQL en producción · redeploy Vercel por hotfix · `db push` masivo · RECOVERY 004+ · desactivar triggers

## Referencias

- Paquete hotfix: [PRODUCTION-HOTFIX-2026-12.md](./PRODUCTION-HOTFIX-2026-12.md)
- Evidencia apply: `artifacts/incidents/PRODUCTION-HOTFIX-EXECUTION-2026-12-28.json`
- Continuidad: `CHECKPOINT.md`