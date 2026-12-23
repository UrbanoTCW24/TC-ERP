# INC-AUTH-01 — Session recovery (causa raíz + G4/G5)

**Fecha incidente:** 2026-12-06 ~18:06 GT (`refresh_token_not_found`, `Session not found`)  
**Ámbito:** Auth cliente + SSR cookies + desarrollo local  
**Fuera de alcance:** INC-CRON-01 (401 cron internos), CAC, Taller, RC2, D1

## Causa raíz

1. **Entorno:** `npm run dev` en **:3000** lee `.env.local` → Supabase **producción** `gpvocfptmsskgfpacadl` (comportamiento previo permitido).
2. **Token:** Refresh token **inválido/rotado** en el navegador (carrera multi-pestaña, logout local parcial, middleware limpiando cookies).
3. **Concorrencia:** Renovación simultánea en middleware SSR (`getUser`), auto-refresh del SDK, `apiFetch.refreshSession`, y `ErpShell.loadUser` → el perdedor recibe `refresh_token_not_found`.
4. **Agravante:** Cookies `sb-*` **compartidas** entre stacks locales si solo cambiaba el puerto Next pero no el namespace Auth; `tcerp_session_id` global entre entornos.

## Remediación G4 (guardrails)

| Control | Implementación |
|---------|----------------|
| Bloqueo local→prod por defecto | `localDevGuard.ts` + `instrumentation.ts`; opt-in `TC_ERP_ALLOW_PROD_SUPABASE_LOCAL=1` |
| QA aislado | Sin cambio de contrato: `dev:isolated` + `assert-qa-isolated-env.ps1` |
| Script operativo | `scripts/assert-local-not-prod-supabase.ps1` |

## Remediación G5 (comportamiento)

| # | Escenario | Evidencia |
|---|-----------|-----------|
| G5-01 | :3001 → 54331 | Automatizado: asserts QA existentes |
| G5-02 | :3002 / 54431 cookies ≠ 54331 | **PASS** unit `authCookieNamespace.test.ts` |
| G5-03 | :3000 bloqueado sin opt-in | **PASS** — `authG5Certification.test.ts` + `assert-local-not-prod-supabase.ps1` (prod `exit=1`, `54331` `exit=0`) |
| G5-04 | Concurrencia refresh | **PASS** — `authG5Certification.test.ts` (3 llamadas simultáneas + peer `REFRESH_IN_FLIGHT` → 1 solo `refreshSession`) |
| G5-05 | Recovery cross-tab | **PASS** — `authG5Certification.test.ts` (`refresh_token_not_found` → `RECOVERY_HALT` broadcast + 0 reintentos) |
| G5-06 | 401 GET un reintento | **PASS** — `authG5Certification.test.ts` (GET 401 → 1 refresh + 1 retry → 200) |
| G5-07 | 401 POST sin retry | **PASS** — `authG5Certification.test.ts` (`apiFetch` `isWriteMethod`, 0 retries) |
| G5-08 | Logout scope local | **PASS** — `authG5Certification.test.ts` (`signOut({ scope: 'local' })`, sin revocación global) |
| G5-09 | Login post-recovery | **PASS** — `authG5Certification.test.ts` (`clearAuthRecoveryHalt` + aislamiento `erpSessionStorageKey` 54331 vs 54431) |

Ejecutar matriz: `npx tsx scripts/qa/auth-g5-scenarios.mts`

## Archivos clave

- `src/lib/auth/sessionRecovery.ts`, `refreshCoordinator.ts`, `authTabSync.ts`
- `src/lib/supabase/authCookieNamespace.ts`, `ssrCookieOptions.ts`, `localDevGuard.ts`
- `src/lib/session/erpSessionStorage.ts`
- `src/lib/http/apiFetch.ts`, `src/middleware.ts`, `src/components/erp-shell.tsx`
- `src/instrumentation.ts`

## Seguridad preservada

- Sin revocación global de refresh tokens.
- Sin cambios RLS / `requireApiUser` / RBAC.
- Limpieza **scope local** + cookies del namespace actual únicamente.

## Dictamen candidato local

| Gate | Estado |
|------|--------|
| Unit + G5 Certification AUTH | **PASS (11/11)** — `authG5Certification.test.ts` (6/6), `sessionRecovery.test.ts` (2/2), `authCookieNamespace.test.ts` (3/3) |
| Guard local-not-prod CLI | **PASS** — `scripts/assert-local-not-prod-supabase.ps1` (prod bloqueado `exit=1`, aislado `exit=0`) |
| Matriz G5 (`auth-g5-scenarios.mts`) | **PASS (9/9 escenarios automatizados)** |
| Typecheck diferencial AUTH | **PASS (0 errores)** |

**Dictamen:** **CERTIFIED** — los 9 escenarios G5 (G5-01..G5-09) están certificados con evidencia ejecutable y sin tocar producción, RLS ni RBAC.

Ver también: [AUTH-01-SESSION-RECOVERY.md](./AUTH-01-SESSION-RECOVERY.md)