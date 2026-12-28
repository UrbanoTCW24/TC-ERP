# TC-ERP — Liberación producción v1.0.0 (paquete GO)

**Dictamen candidato:** `TC_ERP_MASTER_RELEASE_CANDIDATE_READY`  
**Dictamen publicación (este documento):** `TC_ERP_READY_FOR_PRODUCTION_GO` — *sujeto a Preview verificado + autorización única SQL/merge/prod*

| Campo | Valor |
|--------|--------|
| Worktree | `C:\Users\Usuario01\TC-ERP-consolidated-v1` |
| Rama | `release/tc-erp-consolidated-v1` |
| Commit candidato RC2 (código certificado) | `cd9ec41abb5c541b0e757999c1e5ae76a49ef884` |
| Commit RC1 (línea base previa hotfix) | `b347532af78397ba0bd6045040a4b1d37e702745` |
| Tag activo RC2 | `tc-erp-consolidated-v1.0.0-rc2` |
| Tag RC1 (preservado) | `tc-erp-consolidated-v1.0.0-rc1` |
| Repo oficial prod | `https://github.com/jayurbano24/TC-ERP` |
| Fork push (realizado) | `https://github.com/UrbanoTCW24/TC-ERP` rama + tag RC1 |
| PR Preview (fork) | https://github.com/UrbanoTCW24/TC-ERP/pull/3 |

## 1. Consolidación — reproducibilidad Git

- Código candidato **congelado** en `b347532a`; no repetir matriz 20/20 ni reporting 9/9 sin cambios de código.
- Build Vercel: `web/` raíz del repo (`package.json` en raíz del monorepo según proyecto).
- Build local aislado (QA): `scripts/build-isolated-prod.ps1` → `.next-isolated-prod`.
- **Nota árbol de trabajo:** `tsconfig.json` puede incluir rutas `.next-isolated-prod/types` tras build aislado local; no afecta Vercel si no se commitea. Candidato taggeado **sin** ese cambio pendiente.

## 2. Publicación — Git / PR / Preview

| Acción | Estado |
|--------|--------|
| Push rama `release/tc-erp-consolidated-v1` | **OK** → `UrbanoTCW24/TC-ERP` |
| Push tag `tc-erp-consolidated-v1.0.0-rc1` | **OK** → `UrbanoTCW24/TC-ERP` |
| Push `jayurbano24/TC-ERP` | **403** — cuenta activa `UrbanoTCW24`; requiere colaborador PAT `jayurbano24` o PR cross-repo aceptada |
| PR | Abrir hacia `main` en fork; upstream: PR de `UrbanoTCW24:release/tc-erp-consolidated-v1` → `jayurbano24/TC-ERP:main` |
| Vercel Preview | Se genera al abrir/actualizar PR en el proyecto vinculado; **desactivar auto-deploy producción** en branch `main` si aún no está |

### Permisos GitHub a resolver (concreto)

1. `gh auth login` con usuario con **write** en `jayurbano24/TC-ERP`, **o**
2. Merge desde PR cross-repo tras review, **o**
3. Añadir `UrbanoTCW24` como colaborador con push en repo oficial.

## 3. SQL incremental productivo (solo diseño — no ejecutado)

**Proyecto Supabase prod:** `gpvocfptmsskgfpacadl`  
**Ya aplicado en prod** (lectura MCP `schema_migrations`, dic 2026): incluye `290`, `319`, `338`, tarimas `341–343`, CENAM `243–246`/`344–346`, CAC/workshop `300–304`, `306–307`, `312`, `318`, `322–324`, entre otros.

### Paquete faltante para candidato consolidado (orden estricto)

Aplicar **única ventana** con backup/PITR confirmado. Archivos en `supabase/migrations/`:

| Orden | Archivo | Módulo |
|------|---------|--------|
| 1 | `305_prediag_bodega_ingreso_messages_and_guard.sql` | Prediag/bodega (si no existe lógica equivalente en prod) |
| 2 | `316_service_orders_os_label_unbounded_digits.sql` | OS label |
| 3 | `317_cac_classify_structured_unique_violation.sql` | CAC classify |
| 4 | `321_count_workshop_os_all_tabs_single_scan.sql` | Taller tabs |
| 5 | `325_px_obsolete_sap_validation.sql` | **PX obsoleto** — validación G985 |
| 6 | `326_sap_obsolete_catalog_upload.sql` | Catálogo obsoleto / inventario |
| 7 | `327_dsp_perf_dispatch_history.sql` | Historial despacho perf |
| 8 | `328_dsp_perf_history_group_pagination.sql` | |
| 9 | `329_dsp_perf_search_brands_models.sql` | |
| 10 | `330_dsp_perf_list_work_mem.sql` | |
| 11 | `331_dsp_perf_history_grants_authenticated.sql` | |
| 12 | `332_dsp_perf_history_group_heads.sql` | |
| 13 | `333_px_obs_corrections.sql` | PX obs correcciones |
| 14 | `334_px_obs_catalog_delete_where.sql` | |
| 15 | `335_px_obs_grants_lookup.sql` | Lookup serie G985 |
| 16 | `336_px_obs_route_trigger_boxes.sql` | Trigger ruta obsoleto |
| 17 | `337_sap_g985_publish_snapshot_no_stg_id.sql` | **G985** publicación inventario v1 |

**Verificar antes de apply:** que `319` y `338` en prod coinciden con repo (ya reportados aplicados). **No** re-aplicar `345`/`346` BOM ni reset aislado `346` si ya están en prod.

### PX obsoleto si SQL se retrasa

- **Frontend:** rutas PX obsoleto dependen de RPC/tablas `325–336`.
- **Mitigación sin bloquear el resto:** mantener UI obsoleto no enlazada en menú / no habilitar flujo hasta SQL; **no** desactivar recepción PX vigente ni CAC.
- **G985 UI v1:** flag `SAP_G985_IMPORT_V1` (y `SAP_G985_IMPORT_V1_ALLOW_PRODUCTION` si se usa en prod) — puede permanecer `false` en Vercel hasta SQL `326`+`337` aplicados; cargas legacy existentes siguen operando.

### Post-apply

```sql
NOTIFY pgrst, 'reload schema';
```

Validar: `sap_g985_lookup_serial`, tarimas RPC, smoke CAC classify, historial despacho.

## 4. Variables de entorno Vercel (definitivas sugeridas)

| Variable | Producción | Preview QA |
|----------|------------|------------|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase prod URL | Proyecto QA/staging si existe |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Anon prod | Anon QA |
| `SUPABASE_SERVICE_ROLE_KEY` | Secret prod | Secret QA |
| `SUPABASE_JWT_SECRET` | Secret | Secret |
| `USE_CENTRAL_REPORTING` | `true` | `true` |
| `NEXT_PUBLIC_USE_CENTRAL_REPORTING` | `true` | `true` |
| `AUTHZ_ENFORCE` | `true` | `true` |
| `USE_RLS_READS` | rollout acordado (p. ej. `true`) | `true` en QA |
| `NEXT_PUBLIC_DSP_PALLET_UNIT_BOX_V1` | `1` | `1` |
| `SAP_G985_IMPORT_V1` | `true` solo tras SQL 326+337 | `true` en QA certificado |
| `NEXT_PUBLIC_SAP_G985_IMPORT_V1` | idem | `true` |
| `SAP_G985_IMPORT_V1_ALLOW_PRODUCTION` | `true` cuando Dirección autorice import v1 en prod | opcional Preview |
| `NEXT_PUBLIC_TC_ERP_RUNTIME_PROFILE` | omitir o `production` | no usar `isolated-qa` en Vercel |

## 5. Respaldo recuperable

- **Supabase Dashboard:** confirmar PITR / backup diario en `gpvocfptmsskgfpacadl` antes del apply SQL.
- **Vercel:** anotar deployment ID producción actual (`dpl_…`) para rollback de app.
- **Git:** tag RC1 + commit `b347532a` como línea base.

## 6. Procedimiento despliegue (orden)

1. Merge PR `release/tc-erp-consolidated-v1` → `main` en repo oficial (tras Preview OK).
2. Vercel **Preview** smoke (§4 del mandato Dirección).
3. **Autorización única** Dirección: SQL incremental + promote producción.
4. Aplicar migraciones §3 en orden; `NOTIFY pgrst`.
5. Ajustar env Vercel prod (flags G985/reporting/tarimas).
6. Deploy producción desde `main` (manual promote si está configurado).
7. Smoke prod lectura + flujos críticos (5 días estabilización: solo hotfixes reales).

## 7. Rollback

| Capa | Acción |
|------|--------|
| App | Redeploy deployment Vercel anterior estable |
| DB | Preferir forward-fix; restore PITR solo en ventana acordada (migraciones son aditivas en su mayoría) |
| Flags | Revertir `SAP_G985_IMPORT_V1` / `USE_CENTRAL_REPORTING` si el defecto es acotado |

## 8. Validación Preview (pendiente URL)

Tras PR, registrar **URL Preview** de Vercel en este documento (línea siguiente):

- **Preview URL RC2 (tc-erp-qa):** https://tc-erp-cz09xvzqi-synergycores.vercel.app — `dpl_B45YK85nktX3t6JvoxaCTBXBmD5b` @ hotfix `cd9ec41a`
- **Preview pre-hotfix (obsoleto):** https://tc-erp-oxdbri4ez-synergycores.vercel.app
- **Dictamen RC2:** `artifacts/releases/TC_ERP_RC2_READY_FOR_PRODUCTION_GO.md` → `TC_ERP_RC2_READY_FOR_PRODUCTION_GO`

### Smoke mínimo (no repetir certificación completa)

Login · `/recepcion` · `/produccion/taller` · `/bodega` · despacho/tarimas · `/reportes` · `/integracion-sap` (según flags) · usuario sin permiso → 403.

## 9. Riesgos residuales

| Riesgo | Mitigación |
|--------|------------|
| SQL PX 325–336 no aplicado | No habilitar PX obsoleto; flags G985 UI |
| Push bloqueado a repo oficial | PR cross-repo / credenciales `jayurbano24` |
| `USE_RLS_READS` + auditoría | Fix `series-history` ya en candidato |
| Brecha Vercel prod vs `main` actual | Preview valida antes de promote |

## 10. Política de ramas (permanente propuesta)

| Rama | Propósito |
|------|-----------|
| `main` | Estable oficial |
| `develop` | Integración |
| `feature/*` | Nuevas funcionalidades (congeladas post-v1.0.0 hasta estabilización) |
| `hotfix/*` | Urgencias prod |
| `release/*` | Candidatos |

**Estabilización:** 5 días hábiles post-deploy prod — solo hotfixes (login, duplicados, inventario, recepción/despacho, rendimiento).

---

**Solicitud única a Dirección:** autorización para (1) apply SQL §3, (2) merge a `main` repo oficial, (3) promote Vercel producción.