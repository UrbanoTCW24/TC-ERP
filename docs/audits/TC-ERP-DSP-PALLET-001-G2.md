# TC-ERP-DSP-PALLET-001 — G2 UI/UX operativa

**Fecha cierre:** 2025-12-24  
**Rama:** `feature/dsp-pallet-001`  
**Dictamen:** **`G2_BLOCKED`** (funcional, RBAC, UI, G1 regresión y estabilidad **PASS**; **p95 pistoleo &gt; 1 s** en stack `next dev` local)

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
| G1 `dispatchPalletG1.pg.test.ts` (10/10, exit 0) | PASS |
| Pistoleo 100× idempotente API | **p50 ≈ 686–764 ms**, **p95 ≈ 1348–1845 ms** (objetivo p95 &lt; 1000 ms) | **FAIL** |

## Bloqueador dictamen

- **Rendimiento p95** en QA con `next dev --webpack` supera 1 s por compilación/HMR esporádico. p50 cumple. Re-medición recomendada con `next build && next start` en entorno aislado (sin bloquear :3001 manual) antes de elevar a **`G2_PASS`**.

## No alcance

No G3, no merge, no push, no deploy, no producción.

## Referencia activación QA

Scripts: `scripts/dev-isolated.ps1`, `scripts/qa/dsp-pallet-*.mts`, `.gitignore` ampliado para secretos y `.next-isolated`.