# CHECKPOINT — TC-ERP

**Dictamen objetivo:** `TC_ERP_MASTER_DEVELOP_SYNCHRONIZED`  
**Rama habitual:** `develop` @ RC3 `5f5849eb` + gobierno  
**Worktree:** `C:\Users\Usuario01\TC-ERP`  
**Candidato certificado:** tag `tc-erp-consolidated-v1.0.0-rc3` · `5f5849eb`

## Alineación master (2026-12-28)

| Paso | Estado |
|------|--------|
| Gobierno (`docs/governance/*`, health, CI, migraciones check) | **En develop** |
| Base código certificado RC3 | **develop desde `5f5849eb`** |
| Backup pre-merge | `docs/governance/develop-backup-ref.txt` |
| Reporting motor v1 | **Ya en RC3** (ancestro `e57c8c58`) — **no** cherry-pick `544c2560` (mezcla tarimas) |
| Sync `jayurbano24/TC-ERP` | **Preparado** — push/PR cuando permisos OK |
| Deploy prod | **Fuera de alcance** (código gobierno no desplegado en prod aún) |

## Módulos certificados en RC3 (matriz funcional)

| Módulo | Flags / notas |
|--------|----------------|
| Gestión de Tarimas (DSP_PALLET) | `NEXT_PUBLIC_DSP_PALLET_V1` |
| Equipo listo / despacho | Taller + bodega operativos |
| PX obsoleto + G985 | `NEXT_PUBLIC_PX_OBSOLETE_G985_VALIDATION` · migr. 347/348 |
| Integración SAP v1 | Jobs ETL + publicación G985 |
| Motor de reportes | `USE_CENTRAL_REPORTING` |
| Taller · Bodega · Despacho | Matriz master-release 20/20 (consolidated) |

## Gates locales (ejecutar tras cada merge)

`npx tsc --noEmit` · `npm run test:unit` · `npm run build` · `npm run governance:migrations:check`

## Verificación

- UI: localhost tras `npm run dev` (tarimas, taller, bodega, despacho, reporting, PX)
- API: `GET /api/health` → `build.commit` + `functionalFlags`

## Restricciones

No SQL prod · no migraciones prod · no reset/clean/force-push · no re-certificación masiva redundante

## Referencias

`docs/governance/CURRENT_STATUS.md` · `docs/governance/PROJECT_CONTROL.md` · `AGENTS.md`