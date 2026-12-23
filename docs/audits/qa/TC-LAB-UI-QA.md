# TC-LAB — Evidencia QA UI (Fase 1.3)

**Estado:** **PENDING** (Gate G6). Sin `next dev` + credenciales QA en entorno autorizado.

**Estados a verificar (Fase 1.3):** PASS/FAIL, MISSING, EXPIRED, NOT_APPLICABLE_TECHNOLOGY, NOT_APPLICABLE_LEGACY_CYCLE, REQUIRES_REVIEW — badges en individual y contadores en lote.

## Checklist reproducible

1. Iniciar ERP local contra Supabase autorizado (no prod sin gate).
2. Taller → Diagnóstico → abrir equipo individual.
3. Verificar panel **Validación TC-LAB** (PASS/FAIL vs política).
4. Selección masiva (2–25 equipos) → panel **Validación TC-LAB (lote)** con contadores.
5. Cambiar selección antes de terminar carga → estado anterior descartado (`cancelled` en effects).
6. Botón **Actualizar** tras sincronizar corrida en TC-LAB.
7. Enlace a `/reportes/ont-runs`.
8. Confirmar que **Guardar diagnóstico** sigue habilitado (informativo).

## Screenshots esperados

| ID | Escena | Archivo (pendiente) |
| :--- | :--- | :--- |
| QA-01 | PASS + cumple política | `screenshots/qa-01-pass-policy.png` |
| QA-02 | FAIL + cumple política | `screenshots/qa-02-fail-policy.png` |
| QA-03 | MISSING | `screenshots/qa-03-missing.png` |
| QA-04 | Lote resumen | `screenshots/qa-04-batch.png` |
| QA-05 | Error comunicación | `screenshots/qa-05-error.png` |

Adjuntar PNG en revisión independiente.