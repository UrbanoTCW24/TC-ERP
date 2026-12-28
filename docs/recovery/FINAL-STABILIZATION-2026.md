# FINAL STABILIZATION — 2026-12-28

## 1. Entorno desarrollo

| Cambio | Evidencia |
|--------|-----------|
| `npm run dev` / `dev:stop` / `dev:restart` / `dev:status` → **tsx** (Node 24) | `package.json` |
| `next.config.ts` raíz ESM (`import.meta.url`) | evita `__dirname` en config |
| Perfil prod-local | sin cambio · `TC_ERP_ALLOW_PROD_SUPABASE_LOCAL=1` |

## 2. Gates (develop / unified @ RC3+gobierno)

| Gate | Resultado |
|------|-----------|
| `npx tsc --noEmit` | PASS |
| `npm run test:unit` | **788/788** PASS |
| `npm run build` | PASS (sesión 003 + re-run develop) |
| `npm run dev` | PASS — banner prod-local + Ready :3000 |
| `/api/health` | PASS con `build.commitSha` + flags |

## 3. QA aislado (smoke autenticado)

| Paso | Estado |
|------|--------|
| `supabase:isolated:reset` | **BLOQUEADO** — Docker: `No such container: supabase_db_tc-erp-isolated-verify` |
| `npm run dev:isolated` | requiere stack 54331 |
| `test:qa:unified-final:isolated-smoke` | script listo; ejecutar tras Docker + reset + provision-login |
| `test:qa:workshop-p1-security` | requiere `ISOLATED_SUPABASE_*` activo |

**No** se usaron credenciales productivas en scripts. Login QA: `.local/qa-isolated-login.credentials` / `qaLoginCredentials()`.

## 4. Certificaciones reutilizadas (mismo código RC3)

Matriz master-release 20/20 @ RC3 · reporting 9/9 QA aislado (artefactos consolidated-v1) — sin re-cert masiva salvo regresión.

## 5. Publicación

- **Tag candidato:** `tc-erp-final-stabilization-2026` (post-commit)
- **PR:** `develop` → `jayurbano24/TC-ERP` (push pendiente permisos)
- **Preview:** commit exacto + `ENVIRONMENT_MATRIX` flags; sin prod deploy

## Dictamen

**`TC_ERP_RECOVERY_PARTIAL`** hasta ejecutar smoke aislado (`unified-final-isolated-smoke`) con Docker QA levantado.

Tras PASS smoke → **`TC_ERP_UNIFIED_READY_FOR_REVIEW`**.