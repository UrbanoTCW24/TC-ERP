# Matriz de entornos (sin secretos)

| Entorno | App | Supabase | Perfil / notas |
|---------|-----|----------|----------------|
| **Desarrollo** | `localhost:3000` | `.env.local` → prod ref *solo si autorizado* | `NEXT_PUBLIC_TC_ERP_RUNTIME_PROFILE` vacío o `prod-local` |
| **QA aislado** | `:3002` / scripts isolated | `127.0.0.1:54331` / `54332` | `isolated-qa` |
| **QA cloud** | `tc-erp-qa.vercel.app` | `lfykqayczlfkpiiccptu` | Preview; no copiar secretos a prod |
| **Producción** | `tc-erp.vercel.app` | `gpvocfptmsskgfpacadl` | Vercel prod; crons activos |

## Variables funcionales (catálogo)

Valores funcionales: `1` o `true` según módulo. **Rebuild** requerido para `NEXT_PUBLIC_*`.

| Variable | Módulo | Dev aislado | QA cloud | Prod |
|----------|--------|-------------|----------|------|
| `DSP_PALLET_UNIT_BOX_V1` | Tarimas server | `1` | `1` | `1` |
| `NEXT_PUBLIC_DSP_PALLET_UNIT_BOX_V1` | Tarimas UI | `1` | `1` | `1` |
| `SAP_G985_IMPORT_V1` | G985 API | `1` | `1` | `1` |
| `NEXT_PUBLIC_SAP_G985_IMPORT_V1` | G985 UI | `1` | `1` | `1` |
| `SAP_G985_IMPORT_V1_ALLOW_PRODUCTION` | G985 prod gate | — | — | `1` |
| `NEXT_PUBLIC_SAP_G985_IMPORT_V1_ALLOW_PRODUCTION` | G985 prod gate UI | — | — | `1` |
| `USE_CENTRAL_REPORTING` | Reportes server | `true` | `true` | `true` (via FEATURE_FLAGS o directo) |
| `NEXT_PUBLIC_USE_CENTRAL_REPORTING` | Reportes UI | `true` | `true` | `true` |
| `AUTHZ_ENFORCE` | Permisos | `true` aislado | opcional QA | **off hasta GO** |
| `USE_RLS_READS` | Lecturas RLS | `true` aislado | opcional QA | **off hasta GO** |

Verificación post-deploy: `GET /api/health` → `build.flags`.

## Exclusión de paquete Vercel

`.vercelignore`: `.local/`, `artifacts/`, `.env*.local`, builds aislados (ver raíz repo).