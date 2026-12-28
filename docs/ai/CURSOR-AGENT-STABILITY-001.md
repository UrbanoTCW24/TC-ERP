# CURSOR-AGENT-STABILITY-001 — diagnóstico y recuperación

**Fecha:** 2026-12-28  
**Alcance:** entorno local Antonio; sin cambios a TC-ERP funcional salvo política `agent-recovery.mdc`.

## Síntoma

Mensajes recurrentes: *Grok Build lost its agent connection during this turn* / *before this message was confirmed*.

## Evidencia recolectada (sesión)

| Área | Hallazgo |
|------|----------|
| Causa única probada | **No determinada** sin correlación timestamp ↔ logs del host en el instante exacto de cada drop. |
| Hipótesis probables | (1) Timeout de turno largo (build/migración/cert masiva en un solo mensaje). (2) Inestabilidad red/VPN/proxy entre cliente y backend del agente. (3) Presión de memoria (Node/Next múltiples + Docker). |
| Recuperación de trabajo | **CHECKPOINT.md** + **git** + artefactos bajo `artifacts/` y `.tmp-*.log` — ver `.cursor/rules/agent-recovery.mdc`. |
| Prevención vs recuperación | **Prevención:** turnos más cortos, logs a archivo, no duplicar `:3002`/builds tras reconexión. **Recuperación:** leer CHECKPOINT, continuar paso incompleto. |

## Recomendaciones (sin cambiar firewall/DNS/antivirus)

1. Tras desconexión: abrir chat nuevo mencionando worktree + `CHECKPOINT.md`.
2. Builds/certificaciones: `npm run … > .tmp-<nombre>.log 2>&1` y anotar PID/hora en CHECKPOINT.
3. Cursor: actualizar a última estable; revisar *Help → Toggle Developer Tools → Console* en el minuto del drop (captura sin secretos).
4. Red: probar sesión sin VPN; verificar que no haya sleep agresivo en Windows durante jobs >5 min.

## Mecanismo persistente

- Regla: `.cursor/rules/agent-recovery.mdc` (`alwaysApply: true`).
- Índice operativo: `CHECKPOINT.md` (actualizado por bloque).

## Prueba de recuperación local

Simulación: interrumpir chat tras iniciar `test:qa:px-obs-001:functional` → nuevo agente lee CHECKPOINT, verifica si existe `artifacts/px-obs-001-functional.json` reciente y **no** relanza si `verdict: PASS` con mismo commit.