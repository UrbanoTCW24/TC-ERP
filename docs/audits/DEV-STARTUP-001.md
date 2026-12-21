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
| Autenticación con el usuario habitual y persistencia de sesión | **Pendiente de validación manual** |

El ciclo de vida del proceso local queda certificado. La sesión del usuario habitual no se declara porque la contraseña de producción no se escribe desde el agente.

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

## Validación manual pendiente

Con el servidor en marcha, el usuario habitual entra en `http://localhost:3000` con su contraseña de producción, confirma que la sesión abre el ERP y que recargar conserva la sesión. No se usó la contraseña local de `.local/`.

## Restricciones respetadas

No se tocó Supabase Cloud, autenticación, `.env*`, migraciones, el puerto 3000, Vercel ni SAP-IMPORT-PERF-001. `dev:stop` no elimina procesos ajenos a TC-ERP.
