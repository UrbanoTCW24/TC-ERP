# Gestión de releases

## Semántica

- `v1.0.0` — estable (post observación 5 días hábiles)
- `v1.0.1` — hotfix compatible
- `v1.1.0` — feature compatible
- `v2.0.0` — breaking

Tags actuales: `tc-erp-consolidated-v1.0.0-rc1..rc3` @ `5f5849eb`.

## Checklist publicación prod

1. Commit candidato congelado · árbol limpio (`git status`).
2. `npx tsc --noEmit` · `npm run test:unit` · `npm run build`.
3. Migraciones: solo incrementales · registro en `MIGRATION_REGISTRY.md`.
4. Variables funcionales en Vercel (ver `ENVIRONMENT_MATRIX.md`) · redeploy.
5. Preview QA si cambió UI.
6. Smoke autenticado no destructivo.
7. Autorización explícita en chat.
8. Deploy desde commit certificado (no rama flotante).
9. Verificar `GET /api/health` → `build.commitSha` y `build.flags`.
10. Documentar deployment ID + rollback URL anterior.
11. Tag estable.

## Rollback app

Redeploy deployment Vercel anterior (conservar URL en notas de release).

## Rollback DB

SQL puntual / forward-fix — no restore completo automático.