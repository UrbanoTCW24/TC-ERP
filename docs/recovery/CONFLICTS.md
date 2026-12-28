# RECOVERY 001 — Conflictos conocidos

## Git / ramas

| ID | Descripción | Mitigación |
|----|-------------|------------|
| C-01 | `integrate/dsp-pallet-v1` @ `ddd98a07` vs `develop` @ `0059431e` — gobierno duplicado (cherry-pick enmendado) | Usar solo `develop`; no merge rama integrate |
| C-02 | Cherry-pick `544c2560` → conflictos masivos tarimas + reporting | **No aplicar**; reporting ya en RC3 (`e57c8c58` ancestro) |
| C-03 | `release/sap-g985-production-004` @ `db39f6d6` diverge 17 commits de RC3 cada lado | Integrar solo commits **feat** no contenidos tras `git diff` por ruta; priorizar RC3 para PX/security |
| C-04 | Worktrees con miles de **untracked** (SAP, px-obs, cac-classify) | No `cp -r` directorios; clasificar en matriz antes de copiar |
| C-05 | `TC-ERP` local `package.json` / `package-lock.json` modificados (intento `rimraf` tras build roto) | Restaurar desde `0059431e` o unified worktree antes de commit |

## Infra / tooling

| ID | Descripción | Mitigación |
|----|-------------|------------|
| C-06 | `npm ci` EBUSY en Windows con dev/node bloqueando `node_modules` | Gates en `TC-ERP-recovery-unified-001` con `npm install` |
| C-07 | `dev:stop` / `dev:restart` fallan en Node 24 (import sin extensión `.ts`) | Usar `scripts/dev.mts` directo o fix ESM en rama recovery |
| C-08 | Prod `/api/health` sin `build.commit` | Esperado hasta deploy de `0059431e`; no confundir con paridad flags |

## Supabase

| ID | Descripción | Mitigación |
|----|-------------|------------|
| C-09 | Migraciones prod ya aplicadas (305–337, 347, 348, …) | No renumerar ni editar SQL aplicado; `governance:migrations:check` solo en repo |
| C-10 | Reporting CENAM 344–346 histórico en ramas reporting vs BOM fix 345/346 en RC3 | RC3 SSOT; no reimportar desde WT reporting antiguo |