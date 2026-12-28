# TC-ERP — Certificación funcional Master Release (20 controles)

**Worktree:** `C:\Users\Usuario01\TC-ERP-consolidated-v1`  
**Rama:** `release/tc-erp-consolidated-v1`  
**Revisión visual:** http://127.0.0.1:3002/  
**Supabase aislado:** API `127.0.0.1:54331` · DB `127.0.0.1:54332`  
**Matriz JSON:** `artifacts/master-release-functional-20/functional-matrix-20.json`  
**Dictamen:** ver `artifacts/master-release-functional-20/DICTAMEN.txt`

## Gates técnicos preservados

| Gate | Evidencia |
|------|-----------|
| `npx tsc --noEmit` | PASS (post-fix `series-history`) |
| Vitest unitario | **779/779** (`.tmp-gates-summary.txt`) |
| `next build` aislado | `.next-isolated-prod` vía `scripts/build-isolated-prod.ps1` |
| Reporting QA | **9/9** — `artifacts/reporting-cert/2026-12-28-02-03-45/` |
| PX funcional / masivo | `artifacts/px-obs-001-functional.json` |

## Correcciones en alcance (esta sesión)

| Cambio | Causa | Archivo |
|--------|-------|---------|
| Historial serie HTTP 500 con Bearer + `USE_RLS_READS` | `permission denied for table erp_audit_logs` vía cliente RLS | `src/app/api/v1/audit/series-history/route.ts` → lectura con service role tras RBAC |
| T17 catálogo 403 en BUILD | `USE_CENTRAL_REPORTING` ausente en runtime aislado | `scripts/build-isolated-prod.ps1` / `start-isolated-prod.ps1` |
| T16 script E2E G985 v1 | No existía corrida 150k aislado | `scripts/qa/master-release-t16-g985-v1.mts` |
| Criterio T19 | PASS sin historial | `scripts/qa/master-release-t19-consulta.mts` exige `series-history` 200 |

## Matriz T01–T20 (actualizar tras `master-release-functional-20.mts`)

Ver JSON para estado por control, evidencia y `ms`. Capturas UI: `artifacts/master-release-functional-20/screenshots/`.

## Rendimiento registrado

- **T13** P95 pistoleo tarimas: `npm run test:perf:dispatch-pallet-g2` (gate &lt; 1000 ms en BUILD).
- **DSP-PERF** bodega/outbound: `artifacts/dsp-perf-001-full-cert.json`.

## SQL pendiente en producción (`gpvocfptmsskgfpacadl`)

Solo diseño — **no aplicado** en esta certificación (restricción usuario).

| Bloque | Migraciones repo | Notas |
|--------|------------------|-------|
| PX obsoleto | **325–336** | Catálogo G985, validación PX, grants lookup |
| DSP perf histórico | **327–332** | RPC historial / búsqueda |
| SAP G985 publish | **337**, **338** | Snapshot inventario; hardening storage |
| Tarimas | **341–346** | Foundation G1 + BOM reset solo aislado |
| Recuperación finalize | **319** | SHA alineado prod; no re-aplicar si ya existe |

Confirmar orden en `supabase/migrations/` antes de ventana de mantenimiento.

## Variables Vercel (producción)

| Variable | Valor sugerido RC |
|----------|-------------------|
| `NEXT_PUBLIC_SUPABASE_URL` | URL proyecto prod |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Anon prod |
| `SUPABASE_SERVICE_ROLE_KEY` | Service role (secret) |
| `USE_CENTRAL_REPORTING` | `true` |
| `NEXT_PUBLIC_USE_CENTRAL_REPORTING` | `true` |
| `SAP_G985_IMPORT_V1` | `true` (tras certificación 150k) |
| `NEXT_PUBLIC_SAP_G985_IMPORT_V1` | `true` |
| `NEXT_PUBLIC_DSP_PALLET_UNIT_BOX_V1` | `1` |
| `USE_RLS_READS` | según ADR-011 / rollout |
| `AUTHZ_ENFORCE` | `true` |

No versionar secretos. Rotar si hubo exposición en logs.

## Publicación y rollback

1. **Pre:** backup/PITR Supabase · deployment preview con mismos env · smoke login + tarima + reportes.
2. **Deploy:** promover build Vercel desde `release/tc-erp-consolidated-v1` tras tag RC local aprobado.
3. **Post:** aplicar migraciones SQL pendientes en orden · `NOTIFY pgrst, 'reload schema'` si aplica · smoke prod read-only.
4. **Rollback app:** redeploy deployment anterior estable en Vercel.
5. **Rollback DB:** solo con scripts forward-compatible o restore PITR (ventana acordada); no ejecutar SQL destructivo ad hoc.

## Tag RC1

Solo si matriz **20/20 PASS** sin FAIL/BLOCKED:

```text
git tag tc-erp-consolidated-v1.0.0-rc1
```

Emitir entonces `TC_ERP_MASTER_RELEASE_CANDIDATE_READY` en `DICTAMEN.txt`.