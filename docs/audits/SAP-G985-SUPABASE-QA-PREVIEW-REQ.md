# SAP-G985 — Requisitos Supabase QA + Vercel Preview

**Gate:** RC003-UNBLOCK-001 Fase 3  
**Producción (no usar en Preview):** `gpvocfptmsskgfpacadl`

## Inventario MCP (2026-12-23)

| Project ID | Nombre | ¿Apto TC-ERP QA? |
|------------|--------|------------------|
| `gpvocfptmsskgfpacadl` | gurbano@techcommwireless.com | **No** — producción |
| `lyhswvbchbgxhimmivim` | …Project (Claro Ordery) | **No** — otro producto / sin migraciones ERP |
| `lgtpleuvpaohrrgdkkkx` | itad-erp-guatemala | **No** — otro dominio |

**Conclusión:** no existe hoy un proyecto Supabase Cloud dedicado a **TC-ERP QA** listo para Preview. Crear uno nuevo requiere **autorización de coste** (plan Supabase + posible compute).

## Requisitos mínimos del proyecto QA

1. **Proyecto nuevo** en la misma org o dedicada, región cercana a Vercel (`us-west-2` o la del deploy).
2. **Esquema:** aplicar cadena **TC-ERP main** hasta `290`+`307` (baseline prod) + candidato G985 **`338`** obligatorio; **`325`/`337`** solo si se certifica publish PX-OBS en el mismo Preview.
3. **Datos:** fixtures sintéticos (series sembradas, catálogo mínimo); **sin** dump de prod ni PII.
4. **Vercel Preview env** (Environment Variables → Preview only):
   - `NEXT_PUBLIC_SUPABASE_URL` → URL QA
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY` → anon QA
   - `SUPABASE_SERVICE_ROLE_KEY` → service role **solo server** (no `NEXT_PUBLIC_*`)
   - `SAP_G985_IMPORT_V1=1` (si flag activo en Preview)
   - Confirmar **ausencia** de `gpvocfptmsskgfpacadl` en URL/ref
5. **Desactivar en Preview:** crons Vercel que escriban en BD, webhooks SAP/n8n hacia prod, integraciones IClock/SAP real.
6. **Validación:** smoke que `GET /api/health` + lectura `SUPABASE_URL` en runtime no resuelva a prod (script o checklist manual en deploy).

## Hasta entonces

- Dictamen **`PREVIEW_BLOCKED`** permanece.
- QA local sigue en Docker aislado `54331`/`54332` (no sustituto contractual de Preview Cloud).