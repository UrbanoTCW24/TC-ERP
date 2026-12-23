# P0 — Reglas personales en Cursor (manual)

Cursor **no** versiona las User Rules en el repo TC-ERP. Esta checklist es la intervención manual requerida para completar P0.

## Dónde editar

**Cursor → Settings → Rules → User rules** (o reglas compartidas del equipo si duplican lo mismo).

No elimines contenido que duplique `tc-erp-engineering-standards.mdc` solo para acortar: si ya está en el repo con `alwaysApply: true`, **quita la copia del usuario** y deja el SSOT en `.cursor/rules/`.

---

## Paso 1 — TECHCORP Lab fuera de TC-ERP

| Acción | Detalle |
|--------|---------|
| **Desactivar / borrar** | Bloque largo “TECHCORP Lab Platform — Entregables del Proyecto” (DM Go/plugins/iPerf3). |
| **Dónde debe vivir** | Repo `techcorp-lab` o regla de usuario limitada a esa carpeta/workspace. |
| **En TC-ERP** | Solo la línea en engineering: no mezclar proyectos (ya en repo). |

**Seguridad:** no tocar bullets de RLS, prod, transacciones que sean específicos de TC-ERP.

---

## Paso 2 — Quitar MDM UI duplicado

| Acción | Detalle |
|--------|---------|
| **Desactivar / borrar** | User rule “Master Data Memo (MDM): Enterprise UI/UX Architecture” completa. |
| **SSOT** | [.cursor/rules/UIX-UI.mdc](../../.cursor/rules/UIX-UI.mdc) (scoped; se activa al editar `src/**/*.tsx` o `web/src/**`). |

---

## Paso 3 — Patrones ERP

| Acción | Detalle |
|--------|---------|
| **Preferir** | Borrar user rule “Patrones ERP” si repite [.cursor/skills/modern-react-ui-refactor/erp-patterns.md](../../.cursor/skills/modern-react-ui-refactor/erp-patterns.md). |
| **Alternativa** | Dejar 5–10 líneas: “ver skill modern-react-ui-refactor @mention”. |

---

## Paso 4 — Git / PR / comunicación

Mantener **solo** lo que Cursor no infiere del repo:

```markdown
- Commits y push solo cuando lo pida explícitamente.
- PRs vía `gh` cuando lo pida; no force-push a main.
- No actualizar git config ni saltar hooks sin pedido explícito.
```

**Eliminar** versiones largas duplicadas de protocolo commit/PR si el agente ya los tiene por defecto.

---

## Paso 5 — Meta “Nuevas Reglas / Instalación”

Mover a README interno del equipo o borrar si solo explica cómo instalar `.mdc` (ya están en el repo).

---

## Paso 6 — Verificación P0

1. Abrir **chat nuevo** en workspace TC-ERP.
2. Anotar medidor: **Rules** (objetivo: bajar varios K vs ~17K previo).
3. Registrar fila en [TOKEN-MEASUREMENT-MATRIX.md](./TOKEN-MEASUREMENT-MATRIX.md) — columna “real”, no estimada.
4. Marcar P0 en [SESSION-HANDOFF.md](./SESSION-HANDOFF.md) cuando completado.

## Qué NO tocar

- Reglas de seguridad equivalentes a engineering (RLS, no prod, integridad serie/OS).
- Reglas legales/compliance del equipo si no están duplicadas en el repo.