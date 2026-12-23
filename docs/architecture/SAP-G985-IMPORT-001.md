# SAP-G985-IMPORT-001 — Diseño G0

**Estado:** G0 aprobado. G0.1 drift documentado en [SAP-SCHEMA-DRIFT-001.md](../audits/SAP-SCHEMA-DRIFT-001.md). G1-REWORK-001 en worktree (código listo; cert funcional pendiente de QA). G2/G3 solo diseño.  
**Auditoría:** [docs/audits/SAP-G985-IMPORT-001.md](../audits/SAP-G985-IMPORT-001.md)

## Decisión

Reutilizar el bucket `sap-imports`, `sap_import_jobs`, el ETL set-based y `sap_job_finalize_etl`. Cambiar el camino vivo de la UI para que deje de llamar a `parse-upload` y a `match-batch`.

Flujo:

```text
Navegador → TUS a Supabase Storage → job en cola → worker → staging → validación → publicación
```

Vercel autoriza, firma la subida, encola y consulta estado. No recibe el XLSX ni devuelve las 150 000 series.

## Qué se reutiliza

| Componente | Uso |
|------------|-----|
| `sap-imports` | Bucket privado, tope 50 MB |
| `sap_import_jobs` | Trabajo persistente e historial |
| `sap_job_stage_batch` | Inserción set-based; el tamaño de lote se mide, empezando por 1 000 |
| `sap_job_finalize_etl` | Cruce y sync actuales, sin cambiar la regla de 2 materiales / Pendiente Revisión |
| `sap_g985_serial_inventory` | Snapshot que consume PX-OBS-001 |
| `requireSapPrivilegedApi` | Authz de `admin` y `supervisor` |
| `normalizeSerial` | Series como texto |
| `exceljs` | Ya es dependencia; se evalúa el lector en streaming |
| Checkpoint `current_batch` | Base para reanudar un worker |

No se introduce Supabase Queues en el primer corte. La cola operativa es `sap_import_jobs`. Se reevalúa solo si el benchmark muestra que el lease en esa tabla no alcanza.

## Transferencia

- Cliente: **`src/lib/sap/sapStorageUpload.ts`** (TUS propio, 6 MiB por fragmento). No se añade `tus-js-client` salvo justificación escrita.
- Endpoint resumable: `https://<ref>.storage.supabase.co/storage/v1/upload/resumable`.
- Fragmento fijo de 6 MB. Reanudación y progreso real por bytes.
- El servidor emite la ruta y el permiso. El navegador usa el JWT del usuario, no la service role.
- Ruta: `{auth.uid()}/{jobId}/{nombre-saneado}`. Las políticas actuales autorizan por esa primera carpeta. Organización y centro quedan en el job; el archivo G985 trae `Centro` por fila, no un único centro de subida.
- `upsert` desactivado. Un job nuevo usa un `jobId` nuevo. No se pisa un objeto existente.
- Tope de aplicación: 50 MB, igual que el bucket.
- **`complete-upload` (G1):** Vercel solo recibe metadatos (`jobId`, rutas, tamaño declarado). Marca **transferido** (`UPLOADED`) tras comprobar que el objeto existe en Storage (HEAD/metadata), dueño y ruta — **sin** descargar el XLSX ni devolver registros.
- **Validado (G2/G3):** el worker descarga el objeto, calcula SHA-256, aplica integridad ZIP/ratio y valida columnas. El hash del cliente no es prueba.
- Sin Base64 del archivo. El Base64 actual solo codifica metadatos TUS.

## G2 — Runner y cola (diseño, sin implementar)

Objetivo: procesar jobs sin depender del navegador ni de una función serverless que permanezca activa indefinidamente.

| Pieza | Diseño |
|-------|--------|
| Activación | Tras `UPLOADED`, encolar procesamiento; cron o invocación corta que **solo** reclama trabajo |
| Claim atómico | `UPDATE sap_import_jobs SET lease_owner, lease_until, fencing_token WHERE status IN (...) AND (lease_until IS NULL OR lease_until < now())` con fila devuelta |
| Lease / heartbeat | Renovar `lease_until` por tramo; si falla heartbeat, otro runner puede recuperar |
| Fencing token | Monótono por job; rechazar escrituras de staging/checkpoint con token obsoleto |
| Reintentos | Contador por etapa; backoff; errores de negocio no reintentan en bucle |
| Recuperación | Cron busca `lease_until` vencido y jobs `stalled`; reanuda desde `current_batch` / etapa persistida |
| Disparo inicial | Opción A: Vercel cron + route mínima; Opción B: GitHub Action / VM ligera si benchmark exige >800 s |
| No hacer | Bucle `while` infinito en una sola invocación serverless |

Cada invocación del runner ejecuta **un tramo acotado** (hash, un lote de parseo, un lote de staging, o un paso de finalize) y suelta o renueva lease.

## G3 — Staging RAW (diseño, sin implementar)

| Regla | Diseño |
|-------|--------|
| Clave de fila | `(job_id, source_row_number)` — preserva duplicados de serie |
| 12 campos G985 | Material, Texto breve, Número de serie, Centro, Almacén, Lote, Status del sistema, Modificado el, Modificado por, Creado el, Autor, Lote de stock |
| Original vs normalizado | Columnas raw de texto + columnas normalizadas donde aplique (`serial_normalized`, etc.) |
| Valoración | Regla vigente: Lote / Lote de stock → `VALORADO` / `NOVALORAD`; no reescribir desde Status del sistema |
| Cruce | Proyección operativa por `serial_normalized` para `sap_job_stage_batch` / finalize — **sin** eliminar filas RAW por colisión de serie |
| Duplicados | Misma serie + distinto material/valoración → observación de validación, bloqueo de publicación; duplicado exacto → conteo visible, una serie en snapshot (`DISTINCT ON` como hoy) |
| Lotes | Medir; objetivo inicial 1 000 filas por lote RPC |

## Worker

El worker es una función Node en Vercel solo como entorno inicial, y solo si el benchmark cabe en la duración contratada. Una invocación no se asume infinita.

Cada invocación:

1. Toma un lease del job (`lease_owner`, `lease_until`).
2. Avanza un tramo con checkpoint: hash, parseo, staging, validación o publicación.
3. Suelta o renueva el lease.
4. Si el lease vence, otro intento puede retomar desde el checkpoint.

Concurrencia: un solo job publicable a la vez por ambiente. Un segundo job puede subir y quedar en staging, pero no publica mientras otro publica.

Idempotencia: el mismo `jobId` y el mismo hash no duplican staging. Un job `completed` devuelve el resultado ya publicado.

Reintentos: fallos transitorios de Storage o de lote. Un archivo corrupto o una validación de negocio no se reintenta en bucle.

Límites: el worker no carga el libro entero si el lector en streaming cubre el G985. Se mide memoria antes de fijar 500 000 filas.

Disparo inicial: al confirmar la subida, la API marca el job `uploaded` y una invocación corta arranca el worker. Un cron de recuperación busca leases vencidos. Ese cron no existe hoy; se diseña en G2 y no se despliega en G0.

## Staging y campos

Cada fila del G985 se guarda como texto, con número de fila de origen:

- Material
- Texto breve de material
- Número de serie
- Centro
- Almacén
- Lote
- Status del sistema
- Modificado el
- Modificado por
- Creado el
- Autor
- Lote de stock

La clave de staging es `(job_id, source_row_number)`. Una serie repetida no borra la fila.

La serie normalizada sigue siendo la clave de cruce y de `sap_g985_lookup_serial`. Si la misma serie aparece con material o valoración distinta, la validación observa el conflicto y no publica. Si la repetición es exacta, se conservan las filas en staging y el snapshot publica una sola serie, igual que la regla actual de `DISTINCT ON`, dejando el conteo de duplicados visible.

La valoración publicada sigue saliendo de Lote / Lote de stock. No se inventa otra regla.

## Publicación

El snapshot vigente permanece legible durante staging y validación.

La publicación es una transacción:

1. Validar conteos, conflictos y hash.
2. Escribir la versión nueva.
3. Activar esa versión.
4. Recién entonces el lookup PX lee la versión nueva.

No se usa `TRUNCATE` sobre la tabla viva como primer paso. El `TRUNCATE` actual de `sap_g985_publish_inventory_snapshot` queda como deuda a reemplazar en G4, con la misma semántica de foto completa.

No se borran series TC ausentes del archivo. El reset actual a `Sin Coincidencia` se conserva hasta que negocio confirme otra semántica. Ese reset, si se mantiene, ocurre dentro de la misma transacción de publicación.

Si la publicación falla, la transacción revierte y el snapshot anterior sigue activo.

## UI

Se mantiene Integración SAP. La carga muestra:

- selector G985
- progreso de transferencia
- progreso de procesamiento
- totales, válidos, observados, nuevos y modificados
- historial, usuario y fecha
- errores, reintento y confirmación antes de publicar

Al recargar, la pantalla lee el job activo del usuario desde el servidor. `sessionStorage` deja de ser la fuente del avance.

La publicación no ocurre sola al terminar el parseo. El usuario autorizado confirma cuando el job está validado.

## Seguridad

- `prepare`, confirmación, estado, reintento y publicación usan `requireSapPrivilegedApi`.
- El job solo lo ve su autor, o admin/supervisor, igual que la policy actual.
- RLS de staging sigue cerrado a `authenticated`.
- RPC de mutación siguen en `service_role`, llamadas solo después de authz.
- Se rechazan extensión distinta de xlsx/xls/csv, tamaño mayor a 50 MB, ZIP con ratio de compresión anómalo, y fórmulas que el lector no pueda tratar como valor.
- El cliente no puede cambiar `status` del job.
- La service role no sale al navegador.

## Regresión

No se cambian las reglas de recepción, pre-diagnóstico, taller, bodega, despacho, consultas SAP, materiales, valoración, obsoletos ni PX-OBS-001. El lookup por serie publicada sigue siendo el contrato de PX.

## Orden después de aprobar G0

| Gate | Entrega |
|------|---------|
| G1 | TUS directo, sin upsert, hash de servidor, tope 50 MB |
| G2 | Lease, worker por tramos, recuperación |
| G3 | Staging de los 12 campos, lotes medidos |
| G4 | Validación y publicación versionada |
| G5 | UI de progreso e historial |
| G6 | Authz, RLS y regresión de módulos |
| G7 | Benchmark 7/10/20/50 MB y 150k/500k, sin escritura en producción |
| G8 | Despliegue solo con autorización |

## Rollback

Hasta G8, el flujo actual permanece. Si un gate posterior falla en un ambiente aislado, se revierte la migración de ese gate y el snapshot anterior no se toca. Producción no se migra en G0.
