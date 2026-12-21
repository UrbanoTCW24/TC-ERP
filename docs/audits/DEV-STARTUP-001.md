# DEV-STARTUP-001 — Arranque, detención y reinicio de TC-ERP

**Rama:** `fix/dev-env-001`  
**Commit:** `5f40437` — `fix(dev): release port 3000 when the local server stops`  
**Fecha:** 2026-12-21 (America/Mexico_City)  
**Puerto:** 3000, sin cambio  
**Supabase Cloud, autenticación, variables de entorno y migraciones:** no modificados

## Dictamen

| Ámbito | Resultado |
|--------|-----------|
| `npm run dev` inicia y responde HTTP 200 | **PASS** |
| Ctrl+C libera el puerto 3000 | **PASS** |
| Cinco ciclos consecutivos | **PASS** |
| Inicio duplicado | **PASS** |
| Puerto ocupado por otra aplicación | **PASS** |
| Reinicio controlado (`npm run dev:restart`) | **PASS** |
| Acceso en navegador a `http://localhost:3000` | **PASS** (pantalla de login) |
| Autenticación del usuario habitual y sesión | **PASS** (uso observado en el servidor en marcha) |
| Cierre | **CERRADO** |

El ciclo de vida del proceso local queda certificado. La contraseña de producción no se escribió desde el agente. La aceptación funcional sale del uso real posterior: el servidor que quedó en marcha registró el inicio de sesión y la navegación autenticada.

## Causa raíz

`scripts/dev.mts` arrancaba Next con `spawnSync(..., { shell: true })` sobre `npx.cmd`. En Windows eso crea la cadena `npm → cmd → npx → next dev → start-server.js`.

Ctrl+C o el cierre del padre detiene `npm`/`cmd` y deja vivo `node ...\next\dist\server\lib\start-server.js` escuchando en `:::3000`. El siguiente `npm run dev` no inspeccionaba el puerto y fallaba con:

`Error: listen EADDRINUSE: address already in use :::3000`

El listener observado durante el diagnóstico era Next de este repositorio (`start-server.js`), no otra aplicación. `npx --yes tsx` añadía además un proceso lento y una capa extra; los comandos de ciclo de vida pasan a `node` directo (Node v24.14.0).

## Solución

1. Antes de escuchar, se inspecciona el puerto 3000.
2. Si el dueño es TC-ERP, se imprime URL y PID y se sale con código 0. No se abre otra instancia.
3. Si el dueño es otra aplicación, se imprime PID y comando y se sale con código 2. No se cierra ese proceso.
4. Next se lanza con `process.execPath` y `node_modules/next/dist/bin/next`, sin `shell: true`.
5. El PID queda en `.local/dev-next.pid` (gitignored).
6. SIGINT, SIGTERM y SIGHUP ejecutan `taskkill /PID <pid> /T /F` solo sobre el árbol iniciado por esa instancia.
7. Comandos nuevos: `npm run dev:status`, `npm run dev:stop`, `npm run dev:restart`. `dev:stop` y `dev:restart` rechazan un ocupante ajeno.

## Archivos

| Archivo | Cambio |
|---------|--------|
| `scripts/dev.mts` | Preflight de puerto, spawn directo, señales |
| `scripts/dev-status.mts` | Estado JSON del puerto |
| `scripts/dev-stop.mts` | Detiene solo TC-ERP |
| `scripts/dev-restart.mts` | Stop y nuevo arranque en el mismo proceso |
| `src/lib/dev-env/devServerProcess.ts` | netstat, clasificación, pid file, kill de árbol |
| `src/lib/dev-env/devServerProcess.test.ts` | 4 pruebas unitarias |
| `package.json` | `dev`, `dev:status`, `dev:stop`, `dev:restart` vía `node` |
| `.gitignore` | `.local/` |
| `scripts/qa/send-console-ctrl-c.ps1` | Ctrl+C a la consola de la instancia |
| `scripts/qa/dev-startup-001-cert.ps1` | Cinco ciclos en consola propia |
| `scripts/qa/dev-startup-001-extra.ps1` | Puerto ajeno y reinicio |

## Evidencia — cinco ciclos

Corrida `scripts/qa/dev-startup-001-cert.ps1`, 2026-12-21. Cada ciclo: Ready, `GET /` 200, Ctrl+C, puerto sin `LISTENING`.

| Ciclo | Consola npm | Listener | Ready | HTTP | Next detenido | Puerto |
|-------|-------------|----------|-------|------|---------------|--------|
| 1 | 228044 | 239624 | 14.5s | 200 | 240708 | libre |
| 2 | 236524 | 242444 | 16.7s | 200 | 245440 | libre |
| 3 | 242700 | 245372 | 13.9s | 200 | 244484 | libre |
| 4 | 240744 | 246960 | 6.4s | 200 | 239744 | libre |
| 5 | 247112 | 243680 | 15.2s | 200 | 249164 | libre |

Log: `artifacts/dev-startup-001-cert.log`. La primera compilación de `/` tarda entre uno y tres minutos; Ready aparece antes de que HTTP responda.

## Evidencia — casos extra

| Caso | Resultado |
|------|-----------|
| Inicio duplicado | `TC-ERP ya está en ejecución` con URL y PID. Sin `EADDRINUSE`. Puerto libre tras Ctrl+C. Consola 245348, listener 250540. |
| Puerto ajeno | Servidor de prueba `foreign-app` PID 254992. `npm run dev` salió con código 2: «El puerto 3000 está ocupado por otra aplicación». El proceso ajeno siguió respondiendo `foreign-app` y solo después se detuvo el proceso de prueba. |
| Reinicio | `npm run dev:restart`: Ready en 3.7s, HTTP 200, listener 255532, SIGINT sobre PID 255432, puerto libre. |
| Navegador | `http://localhost:3000/` carga «TC-ERP Multimedia» / «Bienvenido de nuevo» con el formulario de inicio de sesión. Recarga posterior igual. |
| Unitarias | `devServerProcess.test.ts` 4/4. |

## Procesos identificados

| Proceso | Rol |
|---------|-----|
| `npm.cmd` / `node scripts/dev.mts` | Padre de la instancia. Recibe Ctrl+C. |
| `node ...\next\dist\bin\next dev --webpack -p 3000` | PID registrado en `.local/dev-next.pid`. |
| `node ...\next\dist\server\lib\start-server.js` | Listener real de `:3000`. Es el que quedaba huérfano. |
| `cmd.exe` «¿Desea terminar el trabajo por lotes?» | Aviso de `npm.cmd` después del SIGINT. El árbol de Next ya fue terminado y el puerto queda libre. |

## Aceptación funcional del usuario

El servidor de `npm run dev` siguió en marcha después de la revisión de la pantalla de login. El log de esa instancia muestra el uso posterior, sin que el agente escribiera la contraseña:

| Señal | Resultado |
|-------|-----------|
| `POST /api/user-session` | 200 |
| `GET /api/authz/me` | 200 |
| Autorización | `allow` para `f568ec2c-7453-4ce0-9cf3-4356fa29e83a`, roles `GERENTE GENERAL`, `admin`, `supervisor`, `gerencia`, módulo `taller` |
| `GET /produccion/taller` | 200, con colas y catálogos del taller en 200 |
| `GET /dashboard` | 200, con KPI en 200 |
| `PATCH /api/user-session` | 200 después del dashboard y otra vez más tarde |

Eso confirma login, middleware y persistencia de sesión del usuario habitual contra Supabase Cloud. No hubo cambios de datos de prueba en este cierre.

## Revisión de los commits

`5f40437` y `524a60d` tocan solo arranque, `.gitignore`, `package.json` y este informe. No incluyen `src` de autenticación, middleware, `vercel.json`, `.vercel/` ni archivos `.env`.

`.gitignore` ya ignora `.env*` y, desde `5f40437`, también `.local/` (pid y secretos locales). El diff de esos dos commits no agrega claves ni contraseñas.

`package.json` deja `dev:local` y añade `dev:status`, `dev:stop` y `dev:restart`. También nombra `test:qa:dev-local:corporate`; el script Playwright correspondiente sigue fuera de estos commits.

Vercel no se desplegó y ningún archivo de configuración de Vercel cambió en estos commits.

## Comprobaciones de cierre (2026-12-21, tarde)

| Comprobación | Resultado |
|--------------|-----------|
| ESLint de los archivos de ciclo de vida | exit 0 |
| Vitest `devServerProcess`, `resolveDevSupabaseEnv`, `localDevGuard.auth02` | 9/9 |
| `npx tsc --noEmit` | exit 2. `devServerProcess.ts` sin diagnóstico. `TS5097` en `scripts/*.mts` que importan `.ts`: el mismo patrón ya existía en `dev-setup.mts` y `dev-preflight.mts`; Node 24 los ejecuta. Quedan errores previos en recepción y trazabilidad, ajenos a este cambio. |
| Estado con el servidor del usuario | `kind=tc-erp`, listener 255224, PID registrado 253220 |
| Segundo `npm run dev` | exit 0, «ya está en ejecución», URL y PID 255224, sin `EADDRINUSE` |
| `npm run dev:stop` | «Puerto 3000 liberado», sin `LISTENING` |
| `npm run dev:local` | banner `Supabase local http://127.0.0.1:54321`, Ready en 19.4s. Luego `dev:stop` liberó el puerto. |
| `npm run dev` restaurado | Ready en 5.6s, listener 159148, `GET /` 200 |

## Seguridad

`npm run dev` conecta con datos reales de producción (`https://gpvocfptmsskgfpacadl.supabase.co`). Los crons internos locales quedan deshabilitados en el proceso. Las pruebas automatizadas de escritura y los agentes de desarrollo no deben usar ese ambiente. El ambiente local opt-in es `npm run dev:local` (API `127.0.0.1:54321`).

## Estado de Git

| Campo | Valor |
|-------|--------|
| Rama | `fix/dev-env-001` |
| Commits de la corrección | `5f40437`, `524a60d` |
| Push | no ejecutado |
| Árbol | hay cambios ajenos sin commitear, fuera de este cierre |

## Restricciones respetadas

No se tocó Supabase Cloud, la arquitectura de autenticación, `.env*`, migraciones, resets, datos productivos, el puerto 3000, Vercel ni SAP-IMPORT-PERF-001. `dev:stop` no elimina procesos ajenos a TC-ERP.
