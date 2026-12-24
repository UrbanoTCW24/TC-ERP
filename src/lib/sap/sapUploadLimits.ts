/** Tamaño máximo archivo G985/CSV (Storage + parseo servidor; proxyClientMaxBodySize 32mb en self-hosted). */
export const SAP_PARSE_UPLOAD_MAX_BYTES = 20 * 1024 * 1024;

export const SAP_PARSE_UPLOAD_MAX_MB = SAP_PARSE_UPLOAD_MAX_BYTES / 1024 / 1024;

/**
 * Límite de subida multipart directa a `/api/sap/parse-upload` en Vercel/serverless (~4.5 MB).
 * Archivos mayores se envían primero a Supabase Storage (sin pasar por el body de la función).
 */
export const SAP_PARSE_UPLOAD_DIRECT_MAX_BYTES = 4 * 1024 * 1024;

export const SAP_PARSE_UPLOAD_DIRECT_MAX_MB = SAP_PARSE_UPLOAD_DIRECT_MAX_BYTES / 1024 / 1024;

/** Tope G1 alineado con el bucket privado sap-imports (50 MB). */
export const SAP_G985_STORAGE_MAX_BYTES = 50 * 1024 * 1024;

export const SAP_G985_STORAGE_MAX_MB = SAP_G985_STORAGE_MAX_BYTES / 1024 / 1024;
