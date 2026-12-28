# TC-ERP — Guía para agentes (índice)

Índice corto. **No** duplica reglas: viven en `.cursor/rules/` y en docs enlazados.

## Gobierno y releases

- Índice: [docs/governance/PROJECT_CONTROL.md](docs/governance/PROJECT_CONTROL.md)
- Estado: [docs/governance/CURRENT_STATUS.md](docs/governance/CURRENT_STATUS.md)
- Regla: [tc-erp-project-governance.mdc](.cursor/rules/tc-erp-project-governance.mdc) (**siempre**)

## Reglas Cursor (repo)

| Regla | Alcance |
|-------|---------|
| [tc-erp-engineering-standards.mdc](.cursor/rules/tc-erp-engineering-standards.mdc) | **Siempre** — seguridad, RLS, transacciones, serie/OS, no prod sin OK |
| [tc-erp-operational-ux.mdc](.cursor/rules/tc-erp-operational-ux.mdc) | Por **glob** — producción, bodega, `modules/workshop`, APIs workshop/warehouse |
| [UIX-UI.mdc](.cursor/rules/UIX-UI.mdc) | Por **glob** — `web/src/**` (presentación) |

Skill UI opcional (bajo demanda): [.cursor/skills/modern-react-ui-refactor/SKILL.md](.cursor/skills/modern-react-ui-refactor/SKILL.md).

## Continuidad y tokens

- Handoff entre chats: [docs/ai/SESSION-HANDOFF.md](docs/ai/SESSION-HANDOFF.md)
- Auditoría contexto Cursor: [docs/ai/CURSOR-TOKEN-OPTIMIZATION-AUDIT.md](docs/ai/CURSOR-TOKEN-OPTIMIZATION-AUDIT.md)
- Perfiles MCP/skills: [docs/ai/MCP-WORKFLOW-PROFILES.md](docs/ai/MCP-WORKFLOW-PROFILES.md)
- P0 user rules (manual): [docs/ai/P0-USER-RULES-CHECKLIST.md](docs/ai/P0-USER-RULES-CHECKLIST.md)
- Medición tokens: [docs/ai/TOKEN-MEASUREMENT-MATRIX.md](docs/ai/TOKEN-MEASUREMENT-MATRIX.md)

## Dominio y auditorías

- Glosario harvesting: [CONTEXT.md](CONTEXT.md)
- Auditorías recientes: [docs/audits/](docs/audits/) (p. ej. KPI QC taller)

## MCP y skills (manual, por perfil)

Configurar en **Cursor → Settings → MCP / Skills** según la tarea. Defaults sugeridos:

| Perfil | MCP | Skills |
|--------|-----|--------|
| ERP día a día | `tc-erp` (repo), Supabase si hace falta lectura | Solo si el flujo lo pide (@skill) |
| SQL / migraciones diseño | Supabase MCP + `list_supabase_migrations` vía tc-erp | `supabase-postgres-best-practices` |
| Deploy / Vercel | Plugin Vercel | `deployments-cicd` |
| Automatización | n8n MCP | workflow SDK |
| Docs / plan sin código | Ninguno o solo `tc-erp` read | — |

Build MCP local: [mcp/tc-erp-server/README.md](mcp/tc-erp-server/README.md).

## P0 — reglas personales (fuera del repo)

En **Cursor → Rules (usuario)** para sesiones TC-ERP:

1. **Quitar** el DM TECHCORP Lab (solo en repo/contexto `techcorp-lab`).
2. **Quitar** duplicado del MDM UI (SSOT: `UIX-UI.mdc` aquí).
3. **Acortar** Git/PR a lo esencial; detalle en flujo commit/PR del agente cuando pidas commit.
4. **Mantener** cualquier regla crítica de seguridad que no esté ya en `tc-erp-engineering-standards`.

Medir ahorro: comparar el medidor de contexto en **chats nuevos** del mismo tipo (antes/después P0+P1).

## App

Código principal: `web/`. Scripts y checks: `web/package.json`.