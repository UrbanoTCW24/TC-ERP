# SAP-G985 — RC003-FINAL-CLOSE

**Fecha:** 2026-12-24  
**Gate:** cierre certificación Preview + publicación evidencias en PR #2  
**Dictamen:** **`READY_FOR_PRODUCTION_APPROVAL`** (condicionado a gates RELEASE-004; sin merge en este gate).

---

## 1. Consolidación GitHub

| Ítem | Valor |
|------|--------|
| Repositorio fork | [UrbanoTCW24/TC-ERP](https://github.com/UrbanoTCW24/TC-ERP) |
| Rama | `release/sap-g985-rc003-sap-only` |
| PR | [Draft #2](https://github.com/UrbanoTCW24/TC-ERP/pull/2) |
| SHA base documental previo | `2e7bbce1` |
| **SHA final (post-cierre)** | Ver commit `docs(sap): RC003 final close…` en PR |

**Incluido en commit:** harness E2E/Playwright, auditoría RECOVERY + este cierre, artefactos JSON de certificación (sin tokens, sin `.env`, sin dumps prod).

**Excluido:** `.next-isolated/`, logs scratch, XLSX temporales Playwright, claves y bypass Vercel.

**Runtime certificado:** sin cambios en `src/` ni APIs desplegadas en Preview (`dpl_Dz9XE4uromZCC7BZ9iimrVPKLR4q`); solo scripts QA y documentación.

---

## 2. Evidencias consolidadas

| Prueba | Resultado |
|--------|-----------|
| Triple E2E Preview | **`FUNCTIONAL_PASS`** |
| Filas por archivo | **149 159** × 3 |
| Filas procesadas acumuladas | **447 477** |
| Tamaño archivo | **16 867 056 B (~16,09 MiB)** |
| ETL `process` (media) | **~33 s** |
| Playwright SAP | **`PLAYWRIGHT_PASS`** |
| Capacidad **certificada** | **≤ ~16 MiB / ≤ 149 159 filas** |
| Capacidad **50 MiB** | **No certificada** |

Artefactos:

- `artifacts/sap-g985-rc003-preview-e2e-triple.json`
- `artifacts/sap-g985-rc003-preview-e2e-run-{1,2,3}.json`
- `artifacts/sap-g985-rc003-playwright-smoke.json`
- `artifacts/sap-g985-rc003-preview-cert-001.json`
- `artifacts/sap-g985-rc003-user-wait-metrics.json`

Recuperación infra: [SAP-G985-RC003-PREVIEW-RECOVERY-001.md](./SAP-G985-RC003-PREVIEW-RECOVERY-001.md).

---

## 3. Tiempo real de carga (usuario)

Desglose desde triple E2E (sin repetir corridas). Ver **`artifacts/sap-g985-rc003-user-wait-metrics.json`**.

| Fase | Qué mide | Media (3 runs) |
|------|----------|----------------|
| **prepare** | Job + URL Storage | ~4,1 s |
| **transfer** | TUS (3 chunks) | ~5,6 s |
| **confirm** | Metadata + validación estructura | ~4,9 s |
| **process** | Staging + cruce + sync BD | **~33 s** |
| **userCloudPath** (suma anterior) | **Espera UX tras subir archivo** | **~48 s** |
| generateXlsx | Solo harness local | ~37 s — **no UX** |
| harnessWall (`total`) | Script completo + seed QA | ~12 min — **no SLA** |

**Recomendación operativa:** planificar **~1 min** de espera en pantalla para un G985 contractual (~16 MiB / 149 k filas) en condiciones Preview QA, más tiempo de subida según ancho de banda del cliente.

---

## 4. Capacidad operativa inicial (recomendada)

| Límite | Valor | Nota |
|--------|-------|------|
| Filas por archivo | **149 159** | Certificado 3× en Preview |
| Tamaño comprimido XLSX | **~16 MiB** | 16 867 056 B observados |
| Bucket técnico (código) | 50 MiB (`SAP_G985_STORAGE_MAX_BYTES`) | **No ampliar alcance operativo sin aprobación** |
| Parse multipart legacy | 20 MiB (`SAP_PARSE_UPLOAD_MAX_BYTES`) | Flujo G985 v1 usa Storage/TUS por encima de 4,5 MB |

**Archivos G985 habituales:** el contrato de certificación RC-003 usa **149 159** filas (~16 MiB comprimido). Cargas reales deben validarse contra ese perfil hasta nueva certificación de capacidad.

**No** declarar certificados los **50 MiB** ni ejecutar cambio de límites en código sin aprobación expresa del alcance inicial.

---

## 5. RELEASE-004

Procedimiento detallado: **[SAP-G985-PRODUCTION-RELEASE-004.md](./SAP-G985-PRODUCTION-RELEASE-004.md)**.

**Siguiente paso autorizado tras aprobación del propietario:** ejecutar RELEASE-004 (no en este gate).

---

## 6. Restricciones respetadas

Sin merge, sin deploy prod, sin migraciones prod, sin flags prod, sin infra nueva, sin costos adicionales.