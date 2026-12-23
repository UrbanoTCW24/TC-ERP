# Perfiles MCP / Skills (configuración manual)

Cursor **no** cambia perfiles automáticamente al abrir archivos. Hay que **habilitar/deshabilitar** servidores MCP (y opcionalmente skills) en **Settings → MCP** por ventana o proyecto.

El `mcp.json` del repo declara solo `tc-erp` + Supabase; el resto son plugins/usuario.

---

## Perfiles independientes

| Perfil | Cuándo usar | MCP encender | MCP apagar (típico) | Skills bajo demanda |
|--------|-------------|--------------|---------------------|-------------------|
| **ERP Default** | Fix backend/ERP general, APIs, `src/lib` | `project-0-TC-ERP-tc-erp` / `tc-erp` | Vercel, n8n, Canva, Outlook, Drive, browser, computer-use, Origin | `diagnosing-bugs` |
| **Supabase / Database** | Migraciones diseño, advisors, SQL lectura | Supabase plugin + `tc-erp` (`list_supabase_migrations`) | Vercel, n8n, Canva | `supabase-postgres-best-practices`, `.agents/skills/supabase` |
| **Frontend / UI** | Componentes, dashboard, Tailwind | `tc-erp` (grep/read) | Supabase salvo tipos; n8n; deploy | `modern-react-ui-refactor`, `ui-ux-pro-max` |
| **QA / Testing** | Playwright, scripts `scripts/qa`, gates | `tc-erp` | Vercel prod tools, Canva | `test-driven-development`, `verification` |
| **Deployment** | Vercel build, logs, promote | `plugin-vercel-vercel` | n8n, Supabase write-heavy | `deployments-cicd` |
| **Documentation** | Audits, handoff, planes | ninguno o solo `tc-erp` read | **todos** los plugins pesados | — |
| **TECHCORP Lab** | Repo lab / Go / plugins (otro workspace) | MCP propios del lab | **Todo** MCP TC-ERP Supabase prod | Skills lab DM — **no** en workspace TC-ERP |

---

## Bajo demanda (no dejar siempre ON)

| Herramienta | Motivo |
|-------------|--------|
| `plugin-vercel-vercel` (~catálogo grande) | Solo deploy/investigación |
| `user-n8n` | Solo automatización |
| `cursor-ide-browser` / `cursor-computer-use` | Solo E2E manual |
| `cursor-origin` | Solo PRs en Origin |
| Canva / Outlook / Google Drive | No TC-ERP core |
| `user-MCP_DOCKER` | Solo si contenedores explícitos |
| Supabase `execute_sql` / `apply_migration` | Solo con aprobación; preferir lectura |

---

## Supabase productivo (TC-ERP)

- Sin `apply_migration` ni SQL destructivo sin aprobación explícita.
- Conciliación de auditoría: lectura + scripts locales.

## Referencia repo

- [mcp/tc-erp-server/README.md](../../mcp/tc-erp-server/README.md)
- [.cursor/mcp.json](../../.cursor/mcp.json)