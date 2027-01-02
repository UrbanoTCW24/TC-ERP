# G985 — Reanudación de transferencia (P0 resume)

| Campo | Valor |
|-------|--------|
| **Job ejemplo** | `e7d9abd6-371a-4b49-9cc2-a13a5675ca44` |
| **Causa** | `createSignedUploadUrl` / TUS sobre objeto ya completo → `The resource already exists` |
| **Corrección (repo)** | Inspección Storage antes de TUS; `confirm-upload` si tamaño/ruta/integridad OK |
| **Deploy** | Pendiente (ventana estabilización P0) |
| **Dictamen objetivo** | `G985_UPLOAD_RESUME_RECOVERY_PASS` tras prueba localhost/QA |

## Archivos

- `SapG985DirectUploadPanel.tsx` — omite TUS si `transfer_complete`; botón «Procesar archivo G985» en `uploaded`; toasts `literalError`
- `resume-upload/route.ts` — `inspectSapG985StorageTransfer`
- `sapG985StorageObjectMeta.ts` — `inspectSapG985StorageTransfer`
- `sapG985UploadConfirm.ts` — sin cambio de contrato (confirm idempotente)

## Series contradictorias (6)

Incidencia **independiente** (OBS-04 G985); no se altera finalize ni inventario publicado (141497 filas).

## Prueba manual

1. Job `uploading` con objeto Storage tamaño = `file_size`.
2. Re-seleccionar mismo `.xlsx` → log «Omitiendo TUS» → `UPLOADED` → ETL.
3. Job ya `uploaded` → «Procesar archivo G985» sin nueva subida.