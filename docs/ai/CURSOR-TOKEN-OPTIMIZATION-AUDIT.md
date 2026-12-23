# TC-ERP — Auditoría de contexto y consumo de tokens (Cursor)

**Fecha:** 2026-12-04  
**Alcance:** Configuración de desarrollo (rules, MCP, skills, sesiones). Sin cambios a lógica de negocio, RLS ni Supabase productivo.  
**Estado:** P1 aplicado en repo (globs, `AGENTS.md`). P0 y perfiles MCP = manual en Cursor. `mcp.json` sin cambios.

---

## 1. Síntoma (lectura del medidor)

| Bucket | Tokens (reportado) | % del límite 200K |
|--------|-------------------|-------------------|
| Conversación | 139.4K | 70% |
| Rules | 17.1K | 9% |
| MCP | 10.3K | 5% |
| Skills | 5.1K | 3% |
| **Total usado** | **181.8K** | **91%** |

**Conclusión:** El cuello de botella principal es la **conversación larga y multi-tema** (auditoría Taller 409 + KPI QC + SQL + despliegues). El overhead fijo (~33K/turno: rules + MCP + skills) se puede recortar, pero **no sustituye** rotar sesiones.

---

## 2. Inventario en repositorio TC-ERP

### 2.1 `.cursor/rules/` (4 archivos; 3 con contenido de producto)

| Archivo | alwaysApply | ~Tamaño | Rol |
|---------|-------------|---------|-----|
| `tc-erp-engineering-standards.mdc` | **true** | ~1.5K chars | Seguridad, RLS, transacciones, idempotencia, pruebas, no prod sin aprobación |
| `tc-erp-operational-ux.mdc` | **true** | ~2.4K chars | Gates UI, estados verificables, anti doble-submit, historial |
| `UIX-UI.mdc` | **true** | ~4.8K chars | MDM presentación (React 19, Next 16, Tailwind v4, Atomic + feature-first) |
| *(ausente)* | — | — | No existe `AGENTS.md` en la raíz del repo |

**Suma repo (solo rules):** ~8.7K caracteres → **~2.2–2.8K tokens** si fueran lo único inyectado.

**Discrepancia 17.1K Rules:** El excedente (~14K tokens) proviene casi seguro de **reglas de usuario / workspace compartidas** fuera del repo, no contabilizadas en `.cursor/rules/`.

### 2.2 Duplicaciones detectadas (repo vs usuario)

| Contenido | En repo | En user rules (sesión actual) | Acción propuesta |
|-----------|---------|--------------------------------|------------------|
| MDM `UIX-UI` completo | `UIX-UI.mdc` | Duplicado íntegro en user rules | **Eliminar de user rules**; SSOT = repo |
| Patrones ERP (dashboard, tablas, kiosco) | `.cursor/skills/.../erp-patterns.md` | User rule “Patrones ERP” | **Consolidar** en skill o rule con `globs` |
| Engineering + operational UX | Dos `.mdc` | Parcialmente repetido en user “principios código” | Mantener repo; **acortar** user rules a git/deploy solo |
| TECHCORP Lab Platform (DM entregables) | No aplica TC-ERP | User rule muy larga (~doc completo) | **Sacar de TC-ERP**; enlace `docs/` solo en repo `techcorp-lab` |
| Meta “Nuevas Reglas / Instalación” | — | User/workspace rule | **On-demand** o README del equipo |

### 2.3 Contradicciones / obsolescencia

| Tema | Observación |
|------|-------------|
| Ruta `src/` en MDM vs monorepo | MDM describe `src/`; código activo principal en `web/src/`. No contradice seguridad; puede confundir al agente → **ajuste puntual** en MDM (`web/src`) al consolidar. |
| `UIX-UI.mdc` `description` vacía | Peor descubrimiento en rule picker; no afecta tokens si `alwaysApply: true`. |
| MCP `tc-erp` duplica UI rules | Recurso `tc-erp://rules/ui-ux` re-lee el mismo MDM → útil **bajo demanda**, no sustituto de alwaysApply. |

### 2.4 Skills en repo

| Skill | Tamaño | Cuándo cargar |
|-------|--------|----------------|
| `.cursor/skills/modern-react-ui-refactor/SKILL.md` | ~6.4K chars | Refactors UI / dashboards |
| `erp-patterns.md` | ~1.6K chars | Referencia ligera (solapa user rule) |

### 2.5 `.agents/skills/` (Supabase)

Paquetes `supabase` + `supabase-postgres-best-practices` (~40 archivos). Cursor puede listarlos en el catálogo global → costo en **Skills ~5.1K** aunque no se lean. Cargar solo vía skill read en tareas SQL/migraciones.

### 2.6 MCP (`.cursor/mcp.json` proyecto)

```json
tc-erp  → node mcp/tc-erp-server (6 tools, acotado al repo)
supabase → project_ref gpvocfptmsskgfpacadl (plugin oficial)
```

**MCP adicional en sesión (usuario/plugins, ~10.3K total):** namespaces observados: `project-0-TC-ERP-tc-erp`, `plugin-supabase-supabase`, `plugin-vercel-vercel` (catálogo grande), `cursor-origin`, `user-n8n`, `cursor-ide-browser`, `cursor-computer-use`, `user-MCP_DOCKER`, Canva, Outlook, Google Drive, GitHub, etc.

---

## 3. Matriz de reglas — mantener / consolidar / bajo demanda

| ID | Regla / fuente | Mantener | Consolidar | Bajo demanda | Notas |
|----|----------------|----------|------------|--------------|-------|
| R1 | `tc-erp-engineering-standards` | **✓ always** | — | — | Crítica: RLS, transacciones, serie/OS, no prod |
| R2 | `tc-erp-operational-ux` | ✓ | → scoped | Parcial | Siempre para **taller/producción/inventario operativo**; no para docs-only |
| R3 | `UIX-UI.mdc` | ✓ | → scoped | MCP resource | `globs`: `web/src/**/*.tsx`, `web/src/app/**` |
| R4 | User: TECHCORP Lab DM | — | — | **✓** | Solo proyecto lab; **0** en chats TC-ERP |
| R5 | User: MDM duplicado | — | **✓ eliminar dup** | — | Ahorro inmediato |
| R6 | User: Patrones ERP | — | **✓** → skill R3 o `erp-ui-patterns.mdc` scoped | — | |
| R7 | User: git commit / PR / comunicación | ✓ mínimo | Acortar a enlaces | Skill create-rule | ~1–2K tokens si están verbosas |
| R8 | Meta “Nuevas Reglas” | — | — | **✓** README equipo | |
| R9 | `CONTEXT.md` (raíz) | — | — | **✓** @mention harvesting | Dominio harvesting, no global |
| R10 | `modern-react-ui-refactor` skill | — | — | **✓** @skill | No listar en user rules |

**Leyenda:** *Consolidar* = un solo SSOT; *Bajo demanda* = no `alwaysApply`, no user rule, MCP/@file/@skill.

---

## 4. Propuesta de re-arquitectura de rules (post-aprobación)

### 4.1 Capa global mínima (~800–1.2K tokens, siempre)

Un solo archivo propuesto: `tc-erp-core.mdc` (fusionar R1 + puntero a R2/R3), contenido:

- Inspeccionar antes de cambiar; TS strict; no SQL destructivo / no prod sin OK.
- RLS servidor; transacciones; idempotencia; trazabilidad serie/OS.
- “Para UI operativa → rule operational-ux; para presentación → UIX-UI (scoped).”

*Alternativa conservadora:* mantener R1 y R2 separados pero bajar R2 a scoped (menos riesgo de olvidar UX en taller).

### 4.2 Capa por módulo (alwaysApply: false + globs)

| Rule propuesta | globs (ejemplo) |
|----------------|-----------------|
| `tc-erp-workshop-taller.mdc` | `web/src/app/**/produccion/**`, `web/src/lib/**/*workshop*`, `supabase/migrations/*workshop*` |
| `tc-erp-ui-presentation.mdc` | Renombrar/adaptar `UIX-UI.mdc` → `web/src/**` |
| `tc-erp-kpi-dashboard.mdc` | `web/src/**/kpi/**`, `web/src/lib/database/kpi*.ts` |
| `tc-erp-supabase-migrations.mdc` | `supabase/migrations/**`, `web/src/lib/database/**` |

### 4.3 `AGENTS.md` (crear opcional, corto)

Índice de 30–40 líneas: enlaces a `docs/ai/SESSION-HANDOFF.md`, `CONTEXT.md`, rules por módulo, “no pegar DM Lab en este repo”. **No** duplicar MDM.

---

## 5. MCP y Skills por flujo de trabajo

| Flujo | MCP recomendado | Skills | Desactivar |
|-------|-----------------|--------|------------|
| Feature UI dashboard | `tc-erp`, opcional Supabase read | `modern-react-ui-refactor` | Vercel, n8n, Canva, browser |
| Taller / operate-batch | `tc-erp`, Supabase **solo lectura** auditoría | `diagnosing-bugs` si debug | computer-use, vercel deploy tools |
| Migraciones / SQL diseño | Supabase MCP, `tc-erp` migrations list | `supabase-postgres-best-practices` | Resto plugins |
| Deploy / CI | `plugin-vercel-vercel` (sesión corta) | `deployments-cicd` | n8n, Canva |
| Automatización n8n | `user-n8n` únicamente | workflow SDK | tc-erp grep masivo |
| Auditoría solo docs | Ninguno o solo `tc-erp` read | — | **Todos** los plugins |

**Principio:** Perfil MCP “TC-ERP default” = `tc-erp` + `supabase`. Segundo perfil “Release” en otra ventana/proyecto Cursor.

---

## 6. Estrategia de sesiones por módulo

| Sesión | Objetivo | Contexto inicial | Cerrar con |
|--------|----------|------------------|------------|
| S-WS | Taller / QC / 409 | `SESSION-HANDOFF` + 1 audit link | Checkpoint CP3 en handoff |
| S-KPI | KPI / productividad | handoff + rutas `kpi-engine` | Tests vitest + SQL rec |
| S-UI | Refactor presentación | UIX scoped + skill refactor | Storybook/smoke manual |
| S-DB | Migraciones diseño | supabase skill + carpeta migration | Sin `execute` prod |
| S-REL | Deploy | Vercel MCP, rama, commit SHA | No mezclar con S-WS |

**Reglas de oro:**

1. **Un hilo ≈ un módulo ≈ un objetivo verificable.**
2. Al superar **~60–80K** tokens de conversación, **nueva sesión** + pegar solo `SESSION-HANDOFF` (≤ 2K tokens).
3. No re-adjuntar auditorías completas; usar rutas `docs/audits/...`.

---

## 7. Estimación de ahorro de tokens

Supuestos: ~4 caracteres/token español/técnico mix; overhead se cobra por mensaje en agente.

| Medida | Ahorro estimado por mensaje (rules+MCP+skills) | Ahorro one-shot (conversación) |
|--------|-----------------------------------------------|----------------------------------|
| Quitar TECHCORP + dup MDM de user rules | **8–12K** | — |
| Scoped UIX + operational (50% sesiones backend/docs) | **1.5–2.5K** promedio | — |
| MCP: solo tc-erp + supabase | **6–8K** | — |
| Reducir catálogo skills visibles (settings) | **2–4K** | — |
| Nueva sesión + handoff vs hilo 139K | — | **~120–135K** |
| **Total típico post-optimización** | **~18–26K** menos fijos (~55–70% del overhead 33K) | **Recupera headroom 200K** |

**Conversación residual objetivo:** handoff 2K + trabajo activo 25–40K + margen → **< 50K** por sprint de chat.

---

## 8. Riesgos si se recorta mal

| Riesgo | Mitigación |
|--------|------------|
| Olvidar UX operativa en taller | Mantener R2 scoped a `produccion/**` + checklist en handoff CP2 |
| Debilitar RLS / prod | **Nunca** quitar R1; no acortar bullets de RLS/transacciones |
| Agente sin stack UI | `globs` + abrir un `.tsx` relevante dispara UIX |
| Pérdida de contexto QC/Taller | `SESSION-HANDOFF.md` obligatorio al cerrar |

---

## 9. Plan de implementación — estado P0–P6

| Fase | Acción | Dictamen | Evidencia |
|------|--------|----------|-----------|
| **P1** | Validar scoped rules + globs `src/` y `web/src/` | **PASS** | §11.1; fix globs 2026-12-04 |
| **P0** | User rules manual | **BLOCKED** (usuario) | [P0-USER-RULES-CHECKLIST.md](./P0-USER-RULES-CHECKLIST.md) |
| **P2** | Perfiles MCP/skills | **PASS** (doc) | [MCP-WORKFLOW-PROFILES.md](./MCP-WORKFLOW-PROFILES.md) — sin auto-switch |
| **P3** | `AGENTS.md` índice | **PASS** | Raíz repo |
| **P4** | Handoff + CP | **PASS** (plantilla) | [SESSION-HANDOFF.md](./SESSION-HANDOFF.md) |
| **P5** | Medición | **BLOCKED** (datos reales) | [TOKEN-MEASUREMENT-MATRIX.md](./TOKEN-MEASUREMENT-MATRIX.md) vacía |
| **P6** | Seguridad + commit aislado | **PASS** | `chore(cursor): …` sin KPI/lab/scripts |

---

## 10. Registro de esta auditoría

| Ítem | Valor |
|------|--------|
| Commit cursor | `733497f` `chore(cursor): optimize scoped rules and AI workflow context` (9 archivos: rules + docs/ai + AGENTS.md) |
| Pruebas | N/A (sin lógica de negocio) |
| Bloqueos | P0 usuario; P5 mediciones reales pendientes |
| WIP excluido del commit | KPI QC (`src/lib/database/kpi*`, dashboard KPI), lab audits, `scripts/qa/*` |

---

## 11. Cierre P1 — validación técnica (2026-12-04)

### 11.1 Frontmatter y sintaxis `.mdc`

| Archivo | `alwaysApply` | `globs` | YAML |
|---------|---------------|---------|------|
| `tc-erp-engineering-standards.mdc` | `true` | — | OK |
| `tc-erp-operational-ux.mdc` | `false` | lista 15 patrones | OK |
| `UIX-UI.mdc` | `false` | `src` + `web/src` ts/tsx/css | OK |

### 11.2 Globs vs rutas reales

Patrones verificados con `Test-Path` en repo: `src/.../taller/page.tsx`, bodega inventario, `modules/workshop`, `lib/api/workshopOperate.ts`, `api/v1/workshop/operate-batch`, `supabase/migrations/289_workshop_*`, espejo `web/src/.../taller`.

**Corrección aplicada:** globs iniciales solo `web/src/**` **no** cubrían el árbol **`src/`** (git tracked). Ampliados a ambos.

### 11.3 Activación esperada (comportamiento Cursor)

| Archivo trabajado | engineering | operational-ux | UIX-UI |
|-------------------|-------------|----------------|--------|
| `docs/**/*.md` | sí | no | no |
| `supabase/migrations/*workshop*` | sí | sí | no |
| `src/app/(erp)/produccion/taller/page.tsx` | sí | sí | sí (.tsx) |
| `src/lib/database/kpi-engine.ts` | sí | no* | sí (.ts) |

\* KPI no es flujo operate-batch; usar @operational-ux si se implementan estados verificables en UI KPI.

### 11.4 Huecos conocidos (mitigación)

| Ruta | Riesgo | Mitigación |
|------|--------|------------|
| `src/lib/database/kpi*.ts` | Sin operational scoped | @mention o ampliar glob si se unifica UX KPI |
| `src/app/kiosko/**` | Sin operational | @mention operational-ux en RRHH/kiosco |
| `src/modules/traceability/**` (dispersión) | Parcial | APIs `warehouse` cubiertas; UI traceability @mention |
| Lab `api/.../lab-certification` | Mezcla lab/taller | Regla engineering: no mezclar TECHCORP |

### 11.5 TC-ERP vs TECHCORP Lab

- Repo rule: engineering § “Proyecto TECHCORP Lab es independiente”.
- P0: quitar DM Lab de **user rules** en workspace TC-ERP.
- Perfil MCP **TECHCORP Lab** solo en otro workspace ([MCP-WORKFLOW-PROFILES.md](./MCP-WORKFLOW-PROFILES.md)).

### 11.6 Seguridad — sin cambios

No se modificaron en este cierre: lógica de negocio, RLS en código/SQL productivo, migraciones apply, gates Orderry (sin touch), integraciones prod, `web/src` app runtime más allá de rules/docs.