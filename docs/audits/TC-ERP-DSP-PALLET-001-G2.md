# TC-ERP-DSP-PALLET-001 — G2 UI/UX operativa

**Fecha cierre:** 2025-12-25  
**Rama:** `feature/dsp-pallet-001`  
**Dictamen:** **`G2_PASS`** (controles 1–4 BUILD, RBAC/RLS en RPC con JWT usuario, G1 **10/10**)  
**Commit corrección G2:** `f2fa16e7` (base funcional certificada: `eb78bd61`)

## Entorno certificado

| Item | Valor |
|------|--------|
| Worktree | `C:\Users\Usuario01\TC-ERP-DSP-PALLET` |
| Next | http://localhost:3001 (`npm run dev:isolated`) |
| Supabase aislado | `tc-erp-isolated-verify` — API `127.0.0.1:54331`, DB `54332` |
| Migraciones | `341`–`343` aplicadas |
| Flags | `DSP_PALLET_UNIT_BOX_V1`, `NEXT_PUBLIC_DSP_PALLET_UNIT_BOX_V1`, `USE_RLS_READS`, `AUTHZ_ENFORCE` |
| :3000 operativo | Sin cambios (`TC-ERP` / `fix/dev-env-001`) |

Credenciales QA: `artifacts/dsp-pallet-isolated-credentials.json` (**gitignored**). Seed: `npx tsx scripts/qa/dsp-pallet-isolated-seed.mts`.

## Entregables UI

| Ruta | Propósito |
|------|-----------|
| `/despacho?tab=gestion_tarimas` | Pestaña integrada en Despacho |
| `/despacho/tarimas` | Dashboard (mismo panel) |
| `/despacho/tarimas/crear` | Apertura + criterios BD-01 |
| `/despacho/tarimas/lista` | Listado filtrable |
| `/despacho/tarimas/historial` | Estados terminales |
| `/despacho/tarimas/[id]` | Detalle, pistoleo, retiro, cierre, reopen/cancel, auditoría |

`loading.tsx` en segmento `tarimas` mitiga el error dev *«invariant expected layout router to be mounted»* en navegación directa (Playwright y reload verificados).

## Seguridad API (Tarimas)

- **`dispatchPalletReadClient`**: lecturas con JWT usuario vía cookie SSR o **Bearer** (`rls_bearer`), sin depender de `service_role` cuando hay token.
- **`enforceDispatchPalletRole`**: RBAC efectivo con `AUTHZ_ENFORCE=true` usando `user.id` de `requireApiUser` (incluye Bearer).
- Sin `GRANT` extra a `service_role` en seed QA como sustituto de RLS.

## Matriz de pruebas

Comando: `npm run test:e2e:dispatch-pallet-g2` → `scripts/qa/dsp-pallet-g2-cert.mts`

Evidencia JSON: `artifacts/tc-erp-dsp-pallet-001-g2-playwright.json`, `artifacts/tc-erp-dsp-pallet-001-g2.json`  
Capturas: `artifacts/dsp-pallet-g2-screenshots/cert-*.png`

| Área | Resultado |
|------|-----------|
| API flujo (open → criterios → scan → dup → remove → close → reopen → cancel → eventos) | PASS |
| Dashboard/list Bearer + RLS | PASS |
| RBAC negativo (`tecnico` → 403 dashboard) | PASS |
| UI pestaña + ruta tarimas + reload | PASS |
| Outbound `sessionStorage` | PASS (sin alterar) |
| G1 `dispatchPalletG1.pg.test.ts` (10/10, exit 0) | PASS (`npx vitest run --root <worktree> --config vitest.pg.config.ts …` desde repo padre si `npm run` en worktree falla por cwd Vitest) |
| Pistoleo 100× idempotente (DEV `:3001`) | p95 ≈ 1720 ms (referencia) | ver BUILD |
| Gate 3×100 BUILD (`test:perf:dispatch-pallet-g2`) | p95 **391 / 271 / 400 ms** | **PASS** |

## Causa raíz — errores BUILD (2025-12-25)

| Error | Causa | Corrección |
|-------|--------|------------|
| `permission denied for table receptions` (seed) | `setAuthSession` → `SET ROLE authenticated` en la misma conexión `pg` del harness; ronda 2+ insertaba como `authenticated` sin privilegio DDL/DML seed | `clearAuthSessionForQaPrep` antes de cada `seedSeriesBatch` y tras `rpcDiagMs` |
| `409 FORBIDDEN: authentication required` (scan API) | `rpcViaDirectPostgresNamed` invocaba `dispatch_pallet_scan_add_tx` sin JWT → `auth.uid()` nulo en `app_assert_any_role` | RPC solo vía PostgREST con `resolveDispatchPalletReadClient(auth)` (Bearer/cookie) |

## Rendimiento BUILD (`:3002`)

| Item | Valor |
|------|--------|
| Dist | `.next-isolated-prod` |
| Servidor | `scripts/start-isolated-prod.ps1` → http://127.0.0.1:3002 |
| Build | `scripts/build-isolated-prod.ps1` |
| Gate | `npm run test:perf:dispatch-pallet-g2` → `artifacts/tc-erp-dsp-pallet-001-g2-perf.json` |

### DEV vs BUILD (pistoleo API, ms)

| Métrica | DEV `:3001` (referencia histórica) | BUILD `:3002` (`tc-erp-dsp-pallet-001-g2-perf.json`, 2025-12-25) |
|---------|-------------------------------------|------------------------------------------------------------------|
| p50 | 850 | 175 / 180 / 149 |
| p95 | 1720 | **391 / 271 / 400** |
| p99 | 2092 | 435 / 334 / 489 |
| Errores / ronda | — | 0 |
| Persistencia 105 ítems | — | PASS |

### Controles progresivos

`npm run test:controls:dispatch-pallet-g2` → `artifacts/tc-erp-dsp-pallet-001-g2-controls.json`

| Control | Criterio | Resultado |
|---------|----------|-----------|
| 1 | Seed aislado ×2 | PASS |
| 2 | Smoke pistoleo BUILD | PASS |
| 3 | 10× scan únicos | PASS |
| 4 | 3×100 perf gate | **G2_PASS** |

### Optimización perf (auth, sin debilitar RBAC)

- Caché Bearer en middleware / `requireApiUser` (validación ES256 vía GoTrue una vez por TTL JWT).
- Bearer-first en `requireApiUser`; `enforceDispatchPalletRole` con identidad resuelta.
- Errores RPC `FORBIDDEN` → HTTP **403** (no 409).

## No alcance

No G3, no merge, no push, no deploy, no producción.

## Referencia activación QA

Scripts: `scripts/dev-isolated.ps1`, `scripts/qa/dsp-pallet-*.mts`, `.gitignore` ampliado para secretos y `.next-isolated`.