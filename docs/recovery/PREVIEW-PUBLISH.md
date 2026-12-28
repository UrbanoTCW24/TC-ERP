# RECOVERY 003 — Preview publicación (sin prod)

## Commit exacto

- **develop:** `4a868d62` (merge recovery 003)
- **Tag:** `tc-erp-recovery-unified-003`

## Vercel Preview (manual, sin credenciales en repo)

1. Push `develop` o rama PR a `jayurbano24/TC-ERP` (requiere permisos).
2. Proyecto QA: `tc-erp-qa` — variables según `ENVIRONMENT_MATRIX.md` (6 flags DSP/G985 + reporting).
3. **No** copiar `.env.local`; configurar en dashboard.
4. Comparar `GET /api/health` Preview vs localhost (`build.commitSha` + `flags`).

## Paridad localhost

Evidencia: `artifacts/recovery-003/health.json` — `commitSha` `4a868d62`, flags tarimas/G985/reporting activos.

## Producción

**Sin GO** — no deploy prod en 003.