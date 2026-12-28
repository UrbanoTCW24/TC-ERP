# TC-ERP RC3 — dictamen operativo

**Dictamen funcional PX:** `PX_OBSOLETE_G985_VALIDATION_FUNCTIONAL_PASS`  
**Dictamen publicación:** `TC_ERP_RC3_READY_FOR_PRODUCTION_GO` — *sujeto a autorización única SQL prod + promote*

| Campo | Valor |
|--------|--------|
| Rama | `release/tc-erp-consolidated-v1` |
| Base RC2 | `cd9ec41a` / tag `tc-erp-consolidated-v1.0.0-rc2` |
| RC3 commit | `5f5849eb` |
| Tag RC3 | `tc-erp-consolidated-v1.0.0-rc3` @ `5f5849eb` |
| **Preview QA RC3** | **https://tc-erp-amlsbbggj-synergycores.vercel.app** |
| Preview previo | https://tc-erp-vo88o0hgb-synergycores.vercel.app (`af5b0eb1`) — obsoleto |

## Certificación aislado (2026-12-28)

| Gate | Resultado | Evidencia |
|------|-----------|-----------|
| Migraciones `347`+`348` | Aplicadas incremental (sin reset) | DB `54332` |
| Matriz 18 | **PASS** | `artifacts/px-obs-g985/functional-matrix-18.json` |
| Functional PX OBS | **PASS** | `artifacts/px-obs-001-functional.json` |
| Massive 70+10 | **PASS** | `artifacts/px-obs-001-massive.json` |
| Inventario 150k lookup | **PASS** (150079 filas, 25/25 samples) | `artifacts/px-obs-g985/inventory-150k-gate.json` |
| Anon EXECUTE revocado | **PASS** (aislado + QA cloud) | `artifacts/px-obs-g985/anon-grants-gate.json` |
| `npx tsc --noEmit` | **PASS** | `.tmp-tsc-rc3.txt` |
| `npm run test:unit` | **788/788 PASS** | `.tmp-vitest-rc3.txt` |
| `npm run build` | **PASS** | `.tmp-build-rc3.log` |

## SQL incremental producción (solo diseño)

Orden sugerido sobre prod `gpvocfptmsskgfpacadl` (ventana única + PITR):

1. Paquete existente consolidado **`305` → `337`** (PX obsoleto + G985 publish + despacho perf) — ver `TC_ERP_PRODUCTION_RELEASE_v1.0.0_GO.md` §3.
2. **`347_px_obs_g985_inventory_only_validation.sql`** — validación PX Obsoleto solo inventario G985.
3. **`348_px_obs_g985_revoke_anon_execute.sql`** — mínimo privilegio RPC PX G985.

Post-apply: `NOTIFY pgrst, 'reload schema';`

## Rollback

- **App:** redeploy Vercel prod estable anterior; Preview RC3 no afecta prod.
- **DB:** forward-fix preferido; PITR solo ventana acordada.
- **Git:** tags `rc1`, `rc2` preservados; RC3 = línea PX G985.

## Bloqueadores P0/P1 abiertos

| ID | Nivel | Bloqueo |
|----|-------|---------|
| P0-GIT | P0 | Push `jayurbano24/TC-ERP` — PR cross-repo |
| P1-SQL | P1 | `325–337` + `347–348` no aplicados en prod |
| P1-ENV | P1 | Flags prod (`USE_CENTRAL_REPORTING`, `AUTHZ_ENFORCE`, G985) post-SQL |

---

## Solicitud única de GO productivo

Autorización para: (1) apply SQL § arriba con backup/PITR, (2) merge a `main` repo oficial, (3) promote Vercel **producción** desde tag `tc-erp-consolidated-v1.0.0-rc3`.

**NO GO** sin SQL `347`+`348` en prod (PX Obsoleto quedaría con lógica `335` o anon expuesto).