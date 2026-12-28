# TC-ERP — Registro central de versiones de migración (numéricas)

Actualizado: 2026-12-05 (RC1 CAC `fix/cac-classify-structured-failure`).

## Reglas

1. **No renumerar** migraciones ya aplicadas en producción.
2. El prefijo numérico del archivo (`NNN_*.sql`) es la clave del ledger `supabase_migrations.schema_migrations.version`.
3. Una colisión entre ramas se resuelve **reservando el siguiente entero libre** en la rama que aún no está en prod, y documentando la reserva aquí.
4. **312** está reservado para CAC RC1 (`312_cac_classify_structured_total_rejection.sql`) en la rama CAC.

## Colisión 311 (resuelta)

| Rama | Archivo en ledger `311` | Notas |
|------|-------------------------|--------|
| `security-hardening` | `311_sh01_lab_station_device_auth.sql` | Publicado en stack verify aislado |
| CAC RC1 (antes) | `311_cac_classify_structured_total_rejection.sql` | **Renumerado a 312** — no mezclar con Hardening |

## Reservas activas (308–312)

| Versión | Rama / propietario | Archivo | Estado en rama CAC |
|---------|-------------------|---------|-------------------|
| 308 | Hardening | `308_sh01_lab_tools_bootstrap_and_rls.sql` | **Ausente** (no incorporar en stack CAC) |
| 309 | Hardening | `309_sh01_p0_revoke_anon_critical_rpcs.sql` | **Ausente** |
| 310 | Hardening | `310_sh01_p0_bodega_tx_revoke_anon.sql` | **Ausente** |
| 311 | Hardening | `311_sh01_lab_station_device_auth.sql` | **Ausente** |
| 312 | **CAC RC1** | `312_cac_classify_structured_total_rejection.sql` | **Presente** — única fuente ledger para RPC `rejected_all` en perfil CAC |
| 313–315 | Reservado (no reutilizar) | — | **Ausente** — reservado por política de coordinación |
| 316 | **INC-CAC-01 (G4)** | `316_service_orders_os_label_unbounded_digits.sql` | **Presente** — generador `os_label` sin truncamiento (PG 15+) + protección inmutabilidad |
| 317 | **INC-CAC-01 (G3)** | `317_cac_classify_structured_unique_violation.sql` | **Presente** — `GET STACKED DIAGNOSTICS` en `classify_equipment_batch_tx_validated_write` |
| 318 | **CAC-PERF-02/04** | `318_cac_classify_perf_setbased_and_tray.sql` | **Presente** — elimina Seq Scan en `series_active_service_order` y `classify_equipment_batch_tx_validated_write`, consolida `upsert_cac_tray_unit_from_os` a 1 query CTE |

## Inventario por línea de rama (migraciones numéricas ≥300 en CAC)

Rama CAC incluye la cadena classify **300–307** y **312**; no incluye 308–311 Hardening.

Otras ramas activas (referencia; validar con `git ls-tree` en cada worktree):

- **Baseline / main productivo:** seguir `list_supabase_migrations` en remoto (fuera de alcance RC1 local).
- **QC hotfix / taller:** usar worktree correspondiente; no mezclar con certificación CAC.
- **Hardening:** 308–311 ocupados; **312 libre** hasta reserva CAC.

## Coordinación futura

Antes de crear `313_*.sql`, consultar este archivo y ambos worktrees (`TC-ERP`, `TC-ERP-cac-classify`, `TC-ERP-security-hardening`). Actualizar la tabla de reservas en el mismo PR que añade la migración.

## Hardening vs RPC CAC

Las migraciones 308–311 de Hardening **no deben** reemplazar `classify_equipment_batch_tx` con una definición que elimine `rejected_all`. CAC persiste el contrato en **312** en su stack aislado; merges a main requieren orden de migración acordado (312 después de 311 en ramas unificadas).