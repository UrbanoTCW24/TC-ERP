# Flujo de desarrollo

## Antes de codificar

1. `git branch --show-current` · `CHECKPOINT.md`
2. Partir de `develop` actualizado (objetivo: basado en RC3).
3. Consultar `MODULE_REGISTRY.md` y migraciones existentes.
4. Criterios de aceptación por módulo.

## Durante

- Commits pequeños por unidad funcional.
- Reutilizar servicios existentes; sin reescribir módulos certificados.
- Pruebas focales (`scripts/qa/*`).

## Integración

1. PR → `develop` → CI verde.
2. Preview `tc-erp-qa`.
3. Release branch `release/*` → certificación → tag.
4. Merge `main` en `jayurbano24` → prod.

## Worktrees

Registrar en `PROJECT_CONTROL.md` al crear. Integrar y archivar cuando el merge esté en `develop`.

## Agentes IA

Leer `CHECKPOINT.md` + `.cursor/rules/tc-erp-project-governance.mdc` al inicio de sesión.