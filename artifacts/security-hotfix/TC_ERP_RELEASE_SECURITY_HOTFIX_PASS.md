# TC_ERP_RELEASE_SECURITY_HOTFIX_PASS

**Rama:** `release/tc-erp-consolidated-v1`  
**Commits:** `2f8f102e` (security), `cd9ec41a` (dev)  
**Tag RC1:** `tc-erp-consolidated-v1.0.0-rc1` @ `b347532a` — **preservado**  
**Tag RC2:** `tc-erp-consolidated-v1.0.0-rc2` @ `cd9ec41a` — **publicado** (`UrbanoTCW24/TC-ERP`)

## FIX 01 — series-history

- `requireOperationalRole` + alcance RLS en `series` **antes** de `querySeriesHistory` (service_role).
- Eliminado `logOnlyRoleCheck` vía meta `roles` en `withErrorHandler`.
- Vitest: `seriesHistoryAuthorization.test.ts` (5 casos).

## FIX 02 — dev Unix

- `spawn` con `detached: true` en Unix; `processGroupId` en `.local/dev-next.pid`.
- `killOwnedDevProcess(-pgid)` en stop/Ctrl+C.

## Regresión ejecutada

| Gate | Resultado |
|------|-----------|
| `npx tsc --noEmit` | PASS |
| `npm run test:unit` | **785/785** PASS |
| `npm run build` | PASS |

## Regresión BUILD aislado (:3002) — RC2

Ejecutado 2026-12-28: **PASS** — `series-history-auth-gate`, T01–T03, T19, `workshop-p1-security-gate` (11/11).

**Linux dev stop/restart:** no ejecutado (host Windows); criterio Unix cubierto por unit + `detached` spawn.

Dictamen consolidado: `artifacts/releases/TC_ERP_RC2_READY_FOR_PRODUCTION_GO.md`.

## CI PR #3

Push a `UrbanoTCW24/TC-ERP` — re-ejecutar checks en GitHub.