# SAP-G985 — RELEASE-004-UNBLOCK-P1-P2

**Fecha:** 2026-12-24  
**Objetivo:** desbloquear backup (P1) y Git upstream (P2) **sin** deploy prod, migraciones prod, flags ni carga G985 real.

## Dictamen

| Gate | Dictamen | Motivo |
|------|----------|--------|
| **P1 Backup / recuperación** | **`P1_BLOCKED`** | No se ejecutó restauración ni prueba de recuperación verificable; falta evidencia operador (fecha/PITR) en Dashboard. |
| **P2 Upstream Git** | **`P2_BLOCKED`** | `gh` activo = **UrbanoTCW24** (push en fork sí); **sin** push a `jayurbano24/TC-ERP`; PR cross-repo imposible (repos no enlazados como fork). |
| **RELEASE-004 global** | **`BLOCKED`** | Hasta P1 verificado + PR mergeable en upstream. |

---

## 1. GitHub — autenticación y permisos

### Estado `gh auth status` (Cursor / máquina local)

| Cuenta | Activa | Estado |
|--------|--------|--------|
| **UrbanoTCW24** | Sí | Token válido; scopes: `repo`, `workflow`, `read:org`, `gist` |
| **jayurbano24** | No | Token **inválido** en keyring (`gh auth login` requerido) |

### Permisos efectivos API (`gh api`)

| Repositorio | Usuario | `push` |
|-------------|---------|--------|
| `jayurbano24/TC-ERP` | UrbanoTCW24 | **false** |
| `UrbanoTCW24/TC-ERP` | UrbanoTCW24 | **true** |

**Causa raíz:** Cursor usa la cuenta **UrbanoTCW24**, no **jayurbano24**. La cuenta con write en upstream no está autenticada en este entorno (aunque lo esté en ChatGPT u otro canal).

### Relación entre repos

- `UrbanoTCW24/TC-ERP`: **`fork: false`**, **`parent: null`** — copia independiente, **no** fork de `jayurbano24/TC-ERP`.
- Por eso `gh pr create --repo jayurbano24/TC-ERP --head UrbanoTCW24:…` falla con *Head repository can't be blank / not all refs are readable*.

### Bases y candidato (certificado)

| Rol | Repo | Rama | SHA |
|-----|------|------|-----|
| Prod desplegado Vercel | `jayurbano24/TC-ERP` | `hotfix/p0-performance-recovery` | **`fb4778e09d427a9f3d2dbc8f121b2324f665e5c7`** |
| Integración G985+hotfix | `UrbanoTCW24/TC-ERP` | `release/sap-g985-production-004` | **`929ea9159c12d471f94b123bec84464fa048e568`** |
| RC003 documental | `UrbanoTCW24/TC-ERP` | `release/sap-g985-rc003-sap-only` | `bb8dbe8f` |

**Diff integrado vs hotfix:** **88 archivos**, +7894 / −101 (solo merge G985 sobre hotfix; merge automático sin conflictos).

### Validación árbol integrado (`929ea915`)

| Check | Resultado |
|-------|-----------|
| `npm run build` | **PASS** |
| `npm run test:unit -- src/lib/sap` | **63/63 PASS** |
| Runtime certificado Preview | Sin cambios `src/` adicionales post-`bb8dbe8f` en esta rama (merge + docs RELEASE-004) |

### Procedimiento exacto para **P2_UPSTREAM_READY** (elegir una vía; no cambiar credenciales no autorizadas)

**Vía A — Recomendada: autenticar `jayurbano24` en Cursor (misma cuenta que ChatGPT)**

```powershell
cd C:\Users\Usuario01\TC-ERP-SAP
gh auth login -h github.com
# Seleccionar cuenta jayurbano24 (browser/device)
gh auth status
# Debe mostrar jayurbano24 activo con scopes repo

git fetch origin urbano
git checkout release/sap-g985-production-004
git pull urbano release/sap-g985-production-004

# Nueva rama en upstream (NO escribir en hotfix/main):
git push origin HEAD:refs/heads/release/sap-g985-004-integration

gh pr create --repo jayurbano24/TC-ERP `
  --base hotfix/p0-performance-recovery `
  --head release/sap-g985-004-integration `
  --title "SAP G985 RC-003 — integración RELEASE-004 (hotfix + G985 v1)" `
  --body-file docs/audits/SAP-G985-RELEASE-004-PR-BODY.md
```

(Crear `SAP-G985-RELEASE-004-PR-BODY.md` opcional con SHA y checklist.)

**Vía B — Colaborador:** en GitHub, `jayurbano24/TC-ERP` → Settings → Collaborators → añadir **UrbanoTCW24** con **Write**. Repetir `git push origin …:release/sap-g985-004-integration` (sigue requiriendo remote `origin` = jayurbano24 y credenciales con push).

**Vía C — Fork oficial:** desde cuenta **jayurbano24**, Fork del repo upstream a una org/user y re-sincronizar; no sustituye Vía A para el push inicial del branch integrado.

### Rama upstream preparada en fork

- **`UrbanoTCW24/TC-ERP` → `release/sap-g985-production-004` @ `929ea915`** (lista para cherry-pick/push a upstream cuando exista auth).

### PR hacia `hotfix/p0-performance-recovery`

**No creado** en `jayurbano24/TC-ERP` en esta sesión (bloqueo P2).

---

## 2. Supabase backup — evaluación recuperación (solo lectura)

**Proyecto:** `gpvocfptmsskgfpacadl` (prod) · región `us-west-2` · Postgres **17.6** · status **ACTIVE_HEALTHY**.

### Qué pudo verificarse sin Dashboard ni restore

| Ítem | Hallazgo |
|------|----------|
| Modificaciones prod | **Ninguna** (solo `SELECT` políticas Storage) |
| Restore en prod | **No ejecutado** |
| Evidencia “último backup” / PITR | **No disponible vía MCP** en esta sesión — requiere **Dashboard** |

### Checklist operador (obligatorio para **P1_BACKUP_VERIFIED**)

1. [Dashboard](https://supabase.com/dashboard/project/gpvocfptmsskgfpacadl/settings/addons) → **Database → Backups** (o Add-ons PITR).
2. Registrar **fecha/hora UTC** del último backup diario y retención (plan Pro: backups diarios; PITR según add-on contratado).
3. Anotar **punto de recuperación** objetivo pre-338 (etiqueta: `RELEASE-004-pre-338-YYYYMMDD-HHMM`).
4. **Copia lógica adicional (recomendada):** `pg_dump` schema+data crítico (SAP: `sap_import_jobs`, series, OS) vía ventana de mantenimiento — sin restaurar en prod.
5. **Prueba de recuperación:** restaurar backup/PITR en **proyecto aislado** (p. ej. rama temporal o QA existente) — **costo posible → aprobación previa** (gate usuario).
6. Alcance mínimo a validar tras restore de prueba: tablas `public.sap_import_jobs`, RLS SAP, bucket **`sap-imports`**, políticas `storage.objects`.

### Procedimiento restore (referencia Supabase)

- **PITR:** Dashboard → Database → Backups → Restore to new project / point in time (si habilitado).
- **Daily backup:** Restore to new project desde snapshot.
- **Riesgo / tiempo:** restore completo típicamente **decenas de minutos a horas** según tamaño; riesgo operativo **alto** si se restaura sobre prod sin ventana.

### Dictamen P1

**`P1_BLOCKED`** hasta que el propietario registre en este doc (o ticket) fecha de backup + decisión sobre drill de restore aislado.

---

## 3. Migraciones — prod vs candidato integrado

### Producción (`schema_migrations` vía MCP)

- **Presentes G985:** `290_sap_g985_storage_and_etl_jobs`, `307_sap_sync_finalize_perf`.
- **Última aplicada (lista MCP):** `324_revoke_anon_count_workshop_os_all_tabs_execute`.
- **Ausentes:** **`338`** (y **`337`**, todas las >324 del repo local si no están en la lista prod).

### Candidato integrado (`929ea915`)

Archivos locales relevantes no aplicados en prod:

| Archivo | Aplicar en RELEASE-004 P3 |
|---------|---------------------------|
| `338_sap_imports_storage_hardening.sql` | **Sí** (única pendiente aprobada) |
| `337_sap_g985_publish_snapshot_no_stg_id.sql` | **No** (PX-OBS / publish fuera de alcance v1) |

### Plan migración controlada (sin ejecutar)

1. Tras **P1_BACKUP_VERIFIED**, aplicar **solo** el SQL de **338** mediante pipeline acordado:
   - Preferir `supabase migration repair` / registro manual + SQL idempotente del archivo, **no** `db push` completo del repo.
   - Alternativa MCP: `apply_migration` con nombre `338_sap_imports_storage_hardening` y contenido exacto del archivo.
2. Verificar post-338: políticas Storage (ver § impacto).

**No ejecutar** `337` ni migraciones QA (332) en prod.

### Impacto SQL 338 (análisis)

**Acción:** `DROP POLICY` `sap_imports_user_update` y `sap_imports_user_delete` en `storage.objects`.

**Estado prod actual (políticas `sap_imports_*`):**

| Política | CMD |
|----------|-----|
| sap_imports_user_insert | INSERT |
| sap_imports_user_select | SELECT |
| sap_imports_user_update | **UPDATE** |
| sap_imports_user_delete | **DELETE** |

**G985 v1:**

- Carga **TUS** / firmada usa **INSERT** (+ lectura SELECT); código evita sobrescritura (`allowOverwrite` / un objeto por job).
- **Reanudación TUS:** PATCH al endpoint TUS, no UPDATE vía policy RLS de objeto ya commitido de forma arbitraria.
- **338 alineado** con hardening: impedir que `authenticated` reemplace/borre objetos vía policies UPDATE/DELETE.

**Riesgo:** consumidores legacy que dependan de **upsert** o **delete** manual de objetos `sap-imports` con rol `authenticated` dejarían de poder hacerlo; flujo certificado G985 no requiere esas policies.

---

## 4. Gates pendientes RELEASE-004

| # | Gate | Estado |
|---|------|--------|
| P0 | Preflight | PASS |
| P1 | Backup verificable | **BLOCKED** |
| P2 | PR upstream → `hotfix/p0-performance-recovery` | **BLOCKED** |
| P3 | Migración **338** sola | READY (plan); **no ejecutada** |
| P4 | Deploy Vercel prod | Pendiente |
| P5 | Flags G985 + ALLOW_PRODUCTION | Pendiente |
| P6 | Primera carga real | Pendiente |
| P7 | Monitoreo 30+ min | Pendiente |

---

## Referencias

- [SAP-G985-PRODUCTION-RELEASE-004.md](./SAP-G985-PRODUCTION-RELEASE-004.md)
- Fork integración: https://github.com/UrbanoTCW24/TC-ERP/tree/release/sap-g985-production-004