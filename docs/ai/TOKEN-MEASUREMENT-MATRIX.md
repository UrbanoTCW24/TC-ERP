# Matriz de medición de contexto Cursor

Comparar **sesiones nuevas** del mismo tipo. Registrar solo lecturas del **medidor de Cursor** (Rules / MCP / Skills / total); no sustituir por estimaciones del audit.

**Baseline histórico (estimado, hilo largo 2026-12-04):** Rules ~17.1K, MCP ~10.3K, Skills ~5.1K, conversación ~139.4K, total ~181.8K/200K.

---

## Plantilla por sesión

| Campo | Valor |
|-------|--------|
| Fecha | |
| Chat ID / nota | |
| Tipo de trabajo | SQL audit / Frontend / Taller / Docs / Deploy |
| Perfil MCP ([MCP-WORKFLOW-PROFILES.md](./MCP-WORKFLOW-PROFILES.md)) | |
| P0 user rules aplicado | sí / no |
| P1 repo (post-commit chore) | sí / no |
| Archivo abierto al medir | |

| Métrica | Tokens | Fuente |
|---------|--------|--------|
| Rules | | real / — |
| MCP | | real / — |
| Skills | | real / — |
| Conversación | | real |
| Total % 200K | | real |

Notas (1–2 líneas):

---

## Escenarios a comparar

| ID | Escenario | Archivo sugerido al abrir | Perfil MCP | Rules esperadas (hipótesis) |
|----|-----------|---------------------------|------------|-------------------------------|
| M1 | Auditoría SQL | `supabase/migrations/289_workshop_operate_batch_tx.sql` | `supabase-database` | engineering solo + bajo operational si migration workshop |
| M2 | Desarrollo frontend | `src/components/ui/button.tsx` o dashboard KPI tsx | `frontend-ui` | engineering + UIX scoped |
| M3 | Operación taller | `src/app/(erp)/produccion/taller/page.tsx` | `erp-default` | engineering + operational + UIX |
| M4 | Documentación | `docs/ai/SESSION-HANDOFF.md` | `documentation` | engineering principalmente |
| M5 | Despliegue | sin código; pregunta Vercel | `deployment` | engineering + MCP Vercel alto |

**Hipótesis** hasta rellenar “real”: tras P0+P1, M4 y M1 deberían mostrar menos Rules que M3.

---

## Registro de mediciones

| ID | Fecha | Tipo | Rules | MCP | Skills | Conv. | Total % | P0 | Notas |
|----|-------|------|-------|-----|--------|-------|---------|-----|-------|
| — | | | | | | | | | *sin mediciones reales aún* |