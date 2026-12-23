# TC-ERP ↔ TC-LAB — Preparación Fase 2 (sin implementación Gate 01)

**Estado:** diseño objetivo listo para revisión. **No** implementar bloqueo transaccional hasta autorización explícita.

## Contrato transaccional objetivo (workshop + gate)

1. **Una sola transacción PostgreSQL** por operación de taller que afecte estado operativo **y** evalúe política TC-LAB activa (versión + snapshot).
2. **Lectura bloqueante** de `lab_gate_settings` (`is_active = true`) + tecnologías/operaciones hijas **dentro de la TX**, antes de mutar serie/OS.
3. **Actor** = JWT usuario (no `service_role`); permisos operacionales alineados a 269.
4. **Idempotencia** en reintentos (misma clave de operación / idempotency key).
5. **Auditoría** enlazada a `lab_gate_policy_audit.version` aplicada en la decisión.
6. `transactional_gate_authorized` permanece **false** hasta fase de arranque autorizada.

## Reconciliación 279 vs 289

| Aspecto | Prod histórico **279** `workshop_operate_series_batch_tx` | Repo/aislado **289** `workshop_operate_batch_tx` |
| :--- | :--- | :--- |
| Granularidad | Por serie / expansión OS | Lote diagnósticos JSON |
| JWT | Usuario final | Usuario final (269 enforce) |
| Política lab | Capa app previa | Capa app previa (hoy) |
| Objetivo Fase 2 | **No modificar 279 en prod** sin gate | Unificar contrato objetivo: TX única con política versionada |

## Puntos de integración Gate 01

| Capa | Archivo / componente | Cambio futuro |
| :--- | :--- | :--- |
| Dominio | `validateLabGateFromRuns`, `resolveDynamicMandatory` | Entrada: `runtimePolicy` + `policyVersion` desde TX |
| API workshop | `workshopOperateService.ts`, `operate-batch/route.ts` | Invocar RPC unificada en lugar de secuencia app |
| RPC | Nueva TX QA (fuera prod hasta gate) | Leer política + operate en misma función |
| Admin | RPC 295 `admin_update_lab_gate_policy_tx` | Independiente; provee versiones para snapshot |

## Dependencias de cierre 1.4 satisfechas

- RPC 295 atómica — **PASS transaccional (QA)**
- JWT E2E — **7/7** (`vitest.isolated.config.ts`)
- RLS + grant 296 `user_roles` SELECT para service_role (QA aislado)