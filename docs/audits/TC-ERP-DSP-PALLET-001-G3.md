# TC-ERP-DSP-PALLET-001 — G3 Integración Outbound / Despacho final

**Dictamen:** **`G3_PASS`**  
**Evidencia:** `artifacts/tc-erp-dsp-pallet-001-g3.json`  
**BUILD:** `http://127.0.0.1:3002` (`.next-isolated-prod`)

## Alcance

- API: `link-outbound`, `unlink-outbound`, `clear-revalidation`, `dispatch` bajo `/api/v1/despacho/pallets/[id]/…`
- RPC existentes en migración `342` (PostgREST + JWT usuario, mismo patrón G2)
- UI detalle tarima: vincular OB, despacho final, revalidación / desvincular
- **BD-04:** `tc-erp.despacho.outbound-tarimas.v1` en `despacho/page.tsx` sin cambios

## Matriz certificada (API)

| Paso | Resultado |
|------|-----------|
| Cerrada → vincular OB → despacho | PASS |
| Persistencia `DESPACHADA` + `dispatched` + `unit_pallet` | PASS |
| Cerrada sin OB → despacho directo | PASS |
| sessionStorage legacy intacto | PASS |

## Nota QA

Seed G3 incluye `prediagnosticos` clase **B** para cumplir trigger `WARRANTY_PROFILE_REQUIRED` al pasar OS a `DESPACHADO` (misma regla que salida Outbound).