# INC-CRON-01 — 401 en procesos internos / cron

**Relacionado con:** ruido Auth observado cerca de INC-AUTH-01 (2026-12-06)  
**Estado:** **Abierto — fuera de AUTH-01**

## Síntoma

Peticiones a `/api/internal/*` con `Authorization: Bearer <CRON_SECRET>` o sin cookie de usuario pueden producir **401** en logs si el middleware o clientes las tratan como sesión de usuario.

## Alcance AUTH-01

AUTH-01 **no** modifica cron, `CRON_SECRET`, ni políticas de `/api/internal/*`. El middleware ya valida cron antes de `hasValidBearer` contra Supabase Auth.

## Próximo paso (incidente propio)

1. Correlacionar 401 por path `/api/internal/` vs refresh de usuario.
2. Verificar schedulers (Vercel Cron, n8n) y cabeceras `x-cron-secret`.
3. Ajustar telemetría para no clasificar cron denegado como fallo de sesión de operador.

**No desplegar fix bajo el paquete INC-AUTH-01.**