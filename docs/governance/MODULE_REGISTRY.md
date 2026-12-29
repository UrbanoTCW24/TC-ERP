# Registro funcional maestro (resumen)

**Commit certificado referencia:** `5f5849eb` (RC3).  
**Leyenda prod:** ✅ código+SQL · ⚠️ requiere flag/env · ❌ pendiente merge Git oficial

| Módulo | Rutas UI (ej.) | API (ej.) | Migraciones clave | Flags | Prod |
|--------|----------------|-----------|-----------------|-------|------|
| Auth / permisos | `/` login | `/api/authz/me` | RLS base | `AUTHZ_ENFORCE` opcional | ✅ |
| Recepción CAC | `/recepcion/cac` | `/api/v1/backoffice/*` | 300–318 | — | ✅ |
| PX Vigentes | `/recepcion/px` | `/api/recepcion/px/*` | 300, 333 | — | ✅ |
| PX Obsoleto + G985 | `/recepcion/px` dest OBSOLETE | `obsolete-g985-lookup` | **347, 348, 354** | inventario publicado; conflicto SAP ≠ no encontrado | ✅ código; 354 QA |
| Bodega obsoleto | `/bodega/obsoleto` | `/api/v1/warehouse/obsolete-*` | 325–336 | — | ✅ |
| Prediagnóstico | backoffice / PX | `prediagnostico/*` | 305 | — | ✅ |
| Taller | `/produccion/taller` | `/api/v1/workshop/*` | 262+, 323 | — | ✅ |
| Bodega | `/bodega` | `/api/v1/warehouse/*` | 305 | `WAREHOUSE_V2` | ✅ |
| Equipo listo | `/despacho` tab listo | `equipo-listo` | 341–343 | — | ✅ |
| **Gestión tarimas** | `/despacho/tarimas/*` | `/api/v1/despacho/pallets/*` | 341–343 | **DSP_PALLET_*** | ⚠️ flags |
| G985 v1 | `/integracion-sap` | `/api/sap/import-jobs/*` | 290, 325, 337, **354** | **SAP_G985_*** | ⚠️ flags; 354 QA only |
| Reportes (9) | `/reportes` | `/api/reports/*` | 053+, CENAM 345–346 | `USE_CENTRAL_*` | ✅ reporting |
| CENAM | reportes | RPC export | 345–346 | — | ✅ |
| Hist. despacho perf | despacho historial | `despacho/history` | 327–332 | — | ✅ SQL |
| Consulta / series | `/series`, `/consulta` | `series-history` | 322 | — | ✅ |

Pruebas: ver `scripts/qa/` por módulo; no re-ejecutar matriz 18/20 sin cambio de alcance.

Expandir filas en futuras iteraciones con SHA de certificación por módulo.