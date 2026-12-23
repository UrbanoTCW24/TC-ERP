# AUTH-01 — Session recovery (investigación 2026-12-06 18:06 GT)

## Síntoma

Errores Supabase Auth `refresh_token_not_found` y `Session not found` en consola/red local (~18:06 GT).

## 1. Qué hay en `localhost:3000`

| Puerto | Comando habitual | Supabase |
|--------|------------------|----------|
| **3000** | `npm run dev` (Next default) | Lee **`.env.local`** en raíz del repo |
| **3001** | `npm run dev:isolated` | **127.0.0.1:54331** vía `NEXT_PUBLIC_TC_ERP_RUNTIME_PROFILE=isolated-qa` |

**Evidencia (solo nombres de host, sin claves):**

- `.env.local`: `NEXT_PUBLIC_SUPABASE_URL=https://gpvocfptmsskgfpacadl.supabase.co`
- `web/.env.local`: misma URL productiva
- `.env.isolated.qa` + `scripts/dev-isolated.ps1`: stack aislado; **no** arranca en :3000

**Conclusión:** cualquier `next dev` en **:3000** con `.env.local` actual está **autorizado explícitamente** contra el proyecto cloud **gpvocfptmsskgfpacadl** (producción operativa). No es un “leak” de QA si se usa `dev:isolated` en :3001; el riesgo es correr `npm run dev` esperando QA sin leer el puerto/perfil.

## 2. Aislamiento QA

- `scripts/assert-qa-isolated-env.ps1` **aborta** si `NEXT_PUBLIC_SUPABASE_URL` contiene `gpvocfptmsskgfpacadl` o cualquier `*.supabase.co` remoto.
- `src/lib/app-config.ts` usa `ISOLATED_SUPABASE_URL` cuando `NEXT_PUBLIC_TC_ERP_RUNTIME_PROFILE=isolated-qa` o hay URL local + URL cloud en `.env.local`.
- `dev:isolated.ps1` elimina `NEXT_PUBLIC_SUPABASE_PROJECT_REF` del entorno del proceso para evitar herencia prod.

## 3. Causa raíz (confirmada en código, sin revocación global)

1. **Refresh token rotado o invalidado localmente** (logout en otra pestaña, cookies borradas por middleware tras error definitivo, cierre parcial de sesión) deja un **refresh token obsoleto** en el cliente.
2. **Renovación concurrente** en el mismo origen:
   - Middleware Edge: `createServerClient` + `auth.getUser()` (refresco vía cookies SSR).
   - Cliente navegador: `@supabase/ssr` `createBrowserClient` (auto-refresh).
   - `apiFetch`: `refreshSession()` manual + reintento ante 401.
   - `ErpShell` `loadUser`: `getUser()` + `refreshSession()` en cold start.
3. El perdedor de la carrera recibe **`refresh_token_not_found`** / **Session not found** — comportamiento esperado de rotación, no RLS ni bypass.
4. Antes del fix AUTH-01, el cliente **seguía reintentando** `refreshSession` y `apiFetch` ante 401 → ráfaga de errores y redirecciones.

Logs unificados Supabase en la ventana 00:04–00:10 UTC no devolvieron filas (auth API no siempre aparece en `logs` ClickHouse); la correlación se apoya en mensajes Auth estándar + rutas de código anteriores.

## 4. Cambio AUTH-01 (cliente, sin tocar RLS/migraciones/prod)

Módulo `src/lib/auth/sessionRecovery.ts`:

- Detecta errores definitivos (misma familia que middleware).
- **`markAuthRecoveryHalted`**: bloquea nuevos `refreshSession` en `apiFetch` / shell.
- **`recoverFromDefinitiveAuthFailure`**: `signOut({ scope: 'local' })` + limpia `tcerp_session_id` (solo este navegador).
- **`redirectToLoginAfterAuthFailure`**: un solo redirect debounced (evita bucles multi-pestaña).

Integrado en: `src/lib/http/apiFetch.ts`, `src/components/erp-shell.tsx`, login `src/app/page.tsx` (`clearAuthRecoveryHalt` tras éxito).

## 5. Criterios de aceptación

| Criterio | Estado |
|----------|--------|
| Cero bucles de refresh con token inválido | Implementado (halt + debounce redirect) |
| Cero QA accidental a prod | Ya existía `assert-qa-isolated-env`; documentado puerto 3000 vs 3001 |
| Login / logout / recuperación | Login limpia halt; logout sigue `scope: local` |
| Sin bypass de seguridad | Sin revoke global; middleware SEC-01 sin cambios de política |

## 6. Validación manual recomendada

1. `npm run dev:isolated` → login en :3001 (debe usar 54331).
2. `npm run dev` → comprobar en Network que Auth apunta a `gpvocfptmsskgfpacadl` solo si se desea prod local.
3. Dos pestañas: login → borrar cookies `sb-*-auth-token` en una → recargar otra: una redirección a `/`, sin spam de refresh.
4. `npx vitest run src/lib/auth/sessionRecovery.test.ts`

## Restricciones respetadas

No revocación global, no RLS, no migraciones, no deploy, no hotfix CAC/Taller.