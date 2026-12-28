# RECOVERY 002 — Paridad visual UI/UX

**Estado:** **PARCIAL** — sin capturas Playwright en esta sesión (dev principal inestable; smoke prod sin AUTH02).

| Ruta / área | Unified local | Worktree histórico | Producción (lectura) | Diferencia probable |
|-------------|---------------|-------------------|----------------------|---------------------|
| Sidebar / layout | `src/app/(erp)/layout.tsx` RC3 | stash@{2} Δ layout | RC3 | Código + flags |
| Dashboard `/` | RC3 | — | RC3 | Datos KPI |
| Despacho `/despacho` | RC3 | DSP stash@{2} | RC3 + flags tarimas | Flags `DSP_PALLET_*` |
| Tarimas `/despacho/tarimas/*` | RC3 | stash@{2} masivo | RC3 | No apply stash |
| Integración SAP | RC3 | SAP WT docs | RC3 | — |
| Recepción PX | RC3 | px-obs WT | RC3 | G985 publicado |
| Taller QC | RC3 | hotfix qc | RC3 | — |
| Reportes | RC3 + `USE_CENTRAL_REPORTING` | reporting WT | RC3 | Flag reporting |
| Health `/api/health` | `build` + flags @ `7128fcdc` | — | sin `build` | Deploy gobierno pendiente |

## Condiciones para cierre

1. `npm run dev` en unified con `.env.local` espejo (sin secretos en repo).
2. Playwright: `test:qa:dev-local:smoke` + rutas tarimas/reportes.
3. Prod: navegación AUTH02 read-only + screenshots enmascarados.

## Dictamen UI

**Bloqueado** hasta Playwright + credenciales; paridad **código** unified ≈ prod RC3; **visual** no certificada en 002.