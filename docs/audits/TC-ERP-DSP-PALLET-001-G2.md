# TC-ERP-DSP-PALLET-001 — G2 UI/UX operativa

**Fecha:** 2026-12-24  
**Base:** `feature/dsp-pallet-001` (post `048f53ed` G1)  
**Dictamen:** **`G2_BLOCKED`** (UI entregada; certificación Playwright + migraciones en stack aislado pendiente de ejecución en esta sesión)

## Entregables UI

| Ruta | Propósito |
|------|-----------|
| `/despacho/tarimas` | Dashboard KPIs + tarimas abiertas recientes |
| `/despacho/tarimas/crear` | Cliente/destino → open RPC; criterios BD-01 → confirm RPC |
| `/despacho/tarimas/lista` | Listado paginado + filtros server-side |
| `/despacho/tarimas/historial` | DESPACHADA / CANCELADA / VINCULADA_OUTBOUND |
| `/despacho/tarimas/[id]` | Detalle, pistoleo, retiro, cierre, reopen/cancel, auditoría |

Navegación: pestaña **Gestión de Tarimas** entre Warranty Pack y Gestión de Outbound (solo con flags). Rutas `/despacho/tarimas/*` reutilizan el mismo panel.  
Outbound + `TARIMA_STORAGE_KEY` sin cambios.

### Por qué no aparecía en localhost (diagnóstico)

| Comprobación | Resultado |
|--------------|-----------|
| Proceso `npm run dev` en terminal | **`C:\Users\Usuario01\TC-ERP`** (rama `fix/dev-env-001` @ `78d1447d`) — **sin código G2** |
| Worktree G2 | **`C:\Users\Usuario01\TC-ERP-DSP-PALLET`** @ `f663287f` (post-ajuste tab: commit siguiente) |
| `DSP_PALLET` en `.env.local` principal | **Ausente** |
| Flags en `npm run dev:isolated` | Escritos en `.env.isolated.qa` generado (`DSP_PALLET_UNIT_BOX_V1=1` + público) |

**URL local (aislado):** `http://127.0.0.1:3001/despacho?tab=gestion_tarimas` tras `cd TC-ERP-DSP-PALLET && npm run dev:isolated` (Supabase aislado 54331/54332; no producción).

## API ampliada (G2)

- `GET /api/v1/despacho/pallets/dashboard` — conteos agregados  
- `GET /api/v1/despacho/pallets/lookup` — clientes paginados  
- `GET /api/v1/despacho/pallets/[id]/events` — auditoría  
- `GET /api/v1/despacho/pallets` — filtros cliente, destino, material, valoración, marca, modelo, fechas  

Pistoleo: `POST …/scan` con idempotency + feedback latencia en UI.

## Feature flags

| Variable | Rol |
|----------|-----|
| `DSP_PALLET_UNIT_BOX_V1` | API/RPC (servidor) |
| `NEXT_PUBLIC_DSP_PALLET_UNIT_BOX_V1` | Navegación + páginas tarimas |

## Pruebas

| Suite | Estado |
|-------|--------|
| G1 `dispatchPalletG1.pg.test.ts` | Re-ejecutar tras commit (`npm run test:integration:dispatch-pallet-g1`) |
| Playwright `npm run test:e2e:dispatch-pallet-g2` | Script + capturas en `artifacts/dsp-pallet-g2-screenshots/` — **requiere** dev + auth + migraciones 341–343 en **DEV aislado** (no producción) |
| p95 pistoleo &lt; 1s | Medición en cliente (`latencyMs` en feedback); informe en JSON Playwright cuando E2E completo |

### Aplicar migraciones (solo aislado)

Verificar `ISOLATED_SUPABASE_URL` / no URL productiva → `supabase db reset` o pipeline upgrade en worktree (sin prod, sin Vercel).

## Compatibilidad hotfix

Rama basada en `main@99428a3`; validar diff contra `hotfix/p0-performance-recovery` antes de integración futura (sin merge en G2).

## Dictamen

**`G2_BLOCKED`** hasta: (1) migraciones 341–343 en QA aislado, (2) suite Playwright G2 PASS con evidencia JSON + capturas, (3) regresión G1 PASS documentada en el mismo commit.

**No G3** / despacho Outbound operativo sin autorización explícita.