# Estado actual — 2026-12-28

## Dictamen operativo

| Área | Estado |
|------|--------|
| **Dictamen master** | `TC_ERP_MASTER_DEVELOP_SYNCHRONIZED` (develop `0059431e`) |
| **Recovery 001** | Inventario + backup + unified worktree; **no** `TC_ERP_UNIFIED_READY` |
| **Desarrollo habitual** | `C:\Users\Usuario01\TC-ERP` · rama **`develop`** @ `0059431e` (RC3 + gobierno) |
| **Producción app** | https://tc-erp.vercel.app · RC3 `5f5849eb` + **6 flags** DSP/G985 |
| **localhost vs prod** | **Código alineado** a RC3; flags en `.env.local` (prod ref) |
| **Supabase prod** | `gpvocfptmsskgfpacadl` · migraciones `305`–`337`, `347`, `348` (sin SQL en esta fase) |
| **Reporting local extra** | **No** cherry-pick `544c2560` (mezcla tarimas); motor v1 ya en RC3 (`e57c8c58`) |

## Sincronización remota (preparada)

1. `git push -u origin develop` (requiere permisos `jayurbano24/TC-ERP`; cuenta `UrbanoTCW24` suele 403 en push directo).
2. Alternativa: PR desde fork `UrbanoTCW24` → `jayurbano24/main`.
3. Deploy prod del commit gobierno: **pendiente** autorización explícita (fuera de este corte).

## Worktrees

| Path | Rama | Notas |
|------|------|-------|
| TC-ERP | `develop` | **Entorno habitual** |
| TC-ERP-consolidated-v1 | `release/tc-erp-consolidated-v1` | RC3 SSOT / certificación |
| Otros feature worktrees | antiguas | Archivar tras validar develop |

## Pendiente autorización

- PR `UrbanoTCW24` → `jayurbano24/main`
- Smoke autenticado prod (`TC_ERP_AUTH02_PASSWORD`)
- Tag `v1.0.0` estable post observación 5 días hábiles