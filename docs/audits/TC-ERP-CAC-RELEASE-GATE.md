# TC-ERP — CAC Classification Release Gate (G9)

**Estado:** RC1 gate **PARTIAL** — ver [TC-ERP-CAC-RC1-FULLSTACK-CERTIFICATION.md](./TC-ERP-CAC-RC1-FULLSTACK-CERTIFICATION.md)  
**Depende de:** `TC-ERP-CAC-REGRESSION-EVIDENCE.md` completo

---

## Release candidate (planeado)

| Commit | Contenido |
|--------|-----------|
| 1 | `fix(cac): preserve structured classification failures` |
| 2 | `fix(cac): enforce transactional guide completion` |
| 3 | `test(cac): certify classification integrity and retries` |

**Migración RC1:** `312_cac_classify_structured_total_rejection.sql` (reserva **312**; **311** = Hardening) — `CREATE OR REPLACE` `classify_equipment_batch_tx` (bloque `v_valid_units = 0` → JSON; permisos y `search_path` sin cambio).

---

## Orden de despliegue (cuando se autorice)

1. Migración SQL prod (función only, sin DML datos).  
2. Deploy app atomico (Backoffice + API classify).  
3. Smoke: CAC-01 + CAC-02 + CAC-04 en staging/prod prueba.  
4. Monitoreo 48h: tasa `classification_outcome=rejected_all`, toasts con `Ref. soporte`, tickets «OS fantasma».

---

## Rollback

| Capa | Acción |
|------|--------|
| App | Redesplegar build anterior |
| SQL | Redeploy función anterior (`303`) — compatible si no se alteró writer |

---

## Riesgos residuales

| ID | Riesgo | Severidad |
|----|--------|-----------|
| R1 | Operadores ven más «guía pendiente» tras quitar CLASIFICADO early | Baja — UX honesta |
| R2 | P1 finalize RPC no incluido en RC1 | Media — P0 reduce pero no unifica TX browser+DB |
| R3 | Lote SAP UI ≠ `sap_document_number` en BD | Baja — soporte con corr + guía recepción |

---

## Criterio GO (RC1)

- [x] G7 ephemeral + unit (41+) + `rc1-http-contract-gate.mts`  
- [~] G7 fullstack: HTTP auth **FAIL** en DB compartida sucia; SQL/RPC **PASS** tras OOB 311  
- [ ] Next RC1 + Playwright toast (bloqueador CERTIFIED)  
- [ ] Aprobación **commit 2** + renumeración migración 311  
- [x] **Sin** apply prod  

**Hash commit RC1:** `a1be9e65536fc9ec144c8cfebfb810b60f85f50c`

---

## Compatibilidad

| Componente | Impacto |
|------------|---------|
| `classify_equipment_batch_tx` | Ampliación contrato (RETURN vs RAISE rechazo total) |
| Browser Backoffice | `completeCurrentGuides`, `persistEquipmentOnComplete` |
| API `classify-equipment-batch` | Mismo runner |
| PostgREST | HTTP 200 + JSON `rejected_all` (no éxito operativo) |
| Runner | Campo `rejectedAll`; `data` ausente si rechazo total |