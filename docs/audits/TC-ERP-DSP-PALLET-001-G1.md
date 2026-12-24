# TC-ERP-DSP-PALLET-001 — G1 Foundation

**Fecha:** 2026-12-24  
**Dictamen:** **`G1_PASS`** (integridad transaccional demostrada en PostgreSQL efímero + concurrencia)

## G1.0 Preflight Git

| Ítem | Valor |
|------|--------|
| Worktree | `C:\Users\Usuario01\TC-ERP-DSP-PALLET` |
| Rama | `feature/dsp-pallet-001` |
| Base | `main` @ `99428a3ee2e9018f0f080faf7478fe2923417bbf` |
| `hotfix/p0-performance-recovery` | @ `fb4778e0` — adelante en tests/workshop; **no** usado como base (pallet independiente de P0 recovery) |
| Aislado de `fix/dev-env-001` / G985 | Sí |
| `npm run dev` | Sin cambios |

## Migraciones (341–343)

| Archivo | Contenido |
|---------|-----------|
| `341_dispatch_pallet_unit_box_g1.sql` | Esquema, RLS lectura, reservas, triggers BD-05, elegibilidad, paridad `workshop_list_listo_os_page` |
| `342_dispatch_pallet_rpc_g1.sql` | RPC dominio + idempotencia (`link_outbound` / `dispatch_tx` presentes pero **sin** API G1) |
| `343_dispatch_pallet_g1_foundation.sql` | `snapshot_sap_validation_ref`, `close_tx` BD-02, inmutabilidad snapshot ampliada |

## Matriz BD-01 … BD-05

| ID | Criterio | Evidencia G1 |
|----|----------|--------------|
| BD-01 | Criterios antes de pistoleo; homogeneidad cliente/destino/material/valoración/marca-modelo | RPC `confirm_criteria_tx` + `scan_add_tx`; tests creación/criterios/material |
| BD-02 | Snapshot al cierre; drift → `REVALIDATION_REQUIRED` sin sobrescribir snapshot | `close_tx` + columna `snapshot_sap_validation_ref`; test drift |
| BD-03 | Reapertura supervisor/admin; no despachadas | `reopen_tx` + test RBAC rol |
| BD-04 | Outbound sessionStorage intacto | Sin cambios en UI; flujo paralelo |
| BD-05 | Reserva exclusiva transversal (tarima / Outbound / etc.) | `dispatch_logistics_reservations` + trigger `current_box_id`; tests OB block + concurrencia |

## Pruebas ejecutadas

```text
cd TC-ERP && npx vitest run --root TC-ERP-DSP-PALLET --config vitest.pg.config.ts \
  src/modules/despacho/pallet/dispatchPalletG1.pg.test.ts --testTimeout=180000
→ 10/10 PASS (2026-12-24), incl. Promise.allSettled concurrencia misma serie / dos tarimas
```

| Caso G0 (alcance G1) | Estado |
|----------------------|--------|
| Creación válida / criterios / material / no elegible | PASS (pg) |
| Reserva dual tarima / incompatible Outbound | PASS (pg) |
| Cierre snapshot / drift SAP / reapertura / cancelación | PASS (pg) |
| RBAC en RPC (bodega vs supervisor reopen) | PASS (pg) |
| Dispatch productivo `dispatch_pallet_dispatch_tx` + API `/dispatch` | **Pendiente G2** |
| Master Box exclusividad end-to-end | **Pendiente** (mismo patrón reservas; sin test dedicado) |
| RLS negativa exhaustive | **Pendiente** (lectura authenticated; escritura solo RPC) |
| Regresión Outbound UI automatizada | **Pendiente** (no tocado código sessionStorage) |

## Alcance G1 vs diferido

- **In:** SQL, RPC foundation, API tras flag `DSP_PALLET_UNIT_BOX_V1` (sin ruta `…/dispatch`).
- **Fuera:** integración Outbound productiva, UI G2, migraciones prod, Vercel.

## Dependencias pendientes

- KPI `count_equipo_listo_by_technology` sin filtro hold tarima (solo `workshop_list_listo_os_page` alineado).
- Cert en Supabase aislado 54332 (opcional duplicar `dispatchPalletG1.pg.test.ts` con `ISOLATED_*`).

## Dictamen final

**`G1_PASS`** — reservas, snapshots, reapertura/cancelación y concurrencia verificadas en PostgreSQL real (efímero).  
**No iniciar G2** sin autorización explícita posterior.