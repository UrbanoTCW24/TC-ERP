import { appConfig } from '@/lib/app-config';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';

/** Supabase recomienda carga reanudable TUS para archivos mayores de 6 MB. */
export const TUS_RESUMABLE_THRESHOLD_BYTES = 6 * 1024 * 1024;

/** Supabase Storage TUS exige fragmentos múltiplos de 6 MB (salvo el último). */
export const TUS_CHUNK_BYTES = 6 * 1024 * 1024;

export type SapStorageUploadMode = 'tus' | 'signed-url';

export type SapStorageUploadProgress = {
  loadedBytes: number;
  totalBytes: number;
  percentage: number;
  mode: SapStorageUploadMode;
  chunkIndex: number;
  totalChunks: number;
};

export type SapStorageUploadOptions = {
  file: File;
  bucket: string;
  path: string;
  token: string;
  signedUrl?: string;
  onProgress?: (progress: SapStorageUploadProgress) => void;
  /** Inyección opcional de fetch para pruebas unitarias. */
  fetchImpl?: typeof fetch;
  /** G985 v1: prohibir sobrescritura en TUS y URL firmada. */
  allowUpsert?: boolean;
};

function toBase64Utf8(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function buildTusUploadMetadata(metadata: Record<string, string>): string {
  return Object.entries(metadata)
    .filter(([, val]) => val !== undefined && val !== '')
    .map(([key, val]) => `${key} ${toBase64Utf8(val)}`)
    .join(',');
}

function resolveContentType(file: File): string {
  if (file.type) return file.type;
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.xlsx')) {
    return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  }
  if (lower.endsWith('.xls')) {
    return 'application/vnd.ms-excel';
  }
  if (lower.endsWith('.csv')) {
    return 'text/csv';
  }
  return 'application/octet-stream';
}

async function getBrowserAuthHeaders(signedToken: string): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    apikey: appConfig.supabase.anonKey,
    'x-signature': signedToken,
  };

  const client = getSupabaseBrowserClient();
  if (client) {
    try {
      const { data } = await client.auth.getSession();
      const accessToken = data.session?.access_token;
      if (accessToken) {
        headers.Authorization = `Bearer ${accessToken}`;
        return headers;
      }
    } catch {
      // Fallback a anonKey + x-signature
    }
  }

  if (appConfig.supabase.anonKey) {
    headers.Authorization = `Bearer ${appConfig.supabase.anonKey}`;
  }
  return headers;
}

function resolveTusLocationUrl(locationHeader: string, baseEndpoint: string): string {
  if (/^https?:\/\//i.test(locationHeader)) {
    return locationHeader;
  }
  const baseUrl = new URL(baseEndpoint);
  return new URL(locationHeader, `${baseUrl.protocol}//${baseUrl.host}`).toString();
}

/**
 * Carga reanudable TUS 1.0.0 directa a Supabase Storage en fragmentos de 6 MB.
 * Si un fragmento falla por red, consulta HEAD para recuperar Upload-Offset y reanuda.
 */
export async function uploadViaTusResumable(
  options: SapStorageUploadOptions
): Promise<{ path: string; mode: SapStorageUploadMode }> {
  const { file, bucket, path, token, onProgress } = options;
  const fetchFn = options.fetchImpl ?? fetch;
  const upsertHeader = options.allowUpsert === false ? 'false' : 'true';

  if (!appConfig.supabase.url) {
    throw new Error('URL de Supabase no configurada para carga TUS.');
  }

  const tusEndpoint = `${appConfig.supabase.url.replace(/\/+$/, '')}/storage/v1/upload/resumable`;
  const contentType = resolveContentType(file);
  const authHeaders = await getBrowserAuthHeaders(token);
  const totalChunks = Math.max(1, Math.ceil(file.size / TUS_CHUNK_BYTES));

  onProgress?.({
    loadedBytes: 0,
    totalBytes: file.size,
    percentage: 0,
    mode: 'tus',
    chunkIndex: 0,
    totalChunks,
  });

  // 1) Crear sesión de subida reanudable en Supabase Storage
  const createRes = await fetchFn(tusEndpoint, {
    method: 'POST',
    headers: {
      ...authHeaders,
      'Tus-Resumable': '1.0.0',
      'Upload-Length': String(file.size),
      'Upload-Metadata': buildTusUploadMetadata({
        bucketName: bucket,
        objectName: path,
        contentType,
        cacheControl: '3600',
      }),
      'x-upsert': upsertHeader,
    },
  });

  if (!createRes.ok) {
    const detail = await createRes.text().catch(() => '');
    throw new Error(
      `No se pudo iniciar sesión TUS en Storage (HTTP ${createRes.status}): ${detail.slice(0, 180)}`
    );
  }

  const location = createRes.headers.get('Location') || createRes.headers.get('location');
  if (!location) {
    throw new Error('Supabase Storage TUS no devolvió cabecera Location.');
  }

  const uploadUrl = resolveTusLocationUrl(location, tusEndpoint);
  let offset = 0;
  let chunkIndex = 0;

  // 2) Enviar fragmentos de 6 MB con recuperación de offset mediante HEAD ante fallos de red
  while (offset < file.size) {
    chunkIndex += 1;
    const end = Math.min(offset + TUS_CHUNK_BYTES, file.size);
    const slice = file.slice(offset, end);

    let lastChunkErr: unknown = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const patchRes = await fetchFn(uploadUrl, {
          method: 'PATCH',
          headers: {
            ...authHeaders,
            'Tus-Resumable': '1.0.0',
            'Upload-Offset': String(offset),
            'Content-Type': 'application/offset+octet-stream',
          },
          body: slice,
        });

        if (!patchRes.ok) {
          const text = await patchRes.text().catch(() => '');
          throw new Error(`Error TUS PATCH (HTTP ${patchRes.status}): ${text.slice(0, 160)}`);
        }

        const nextOffsetHeader =
          patchRes.headers.get('Upload-Offset') || patchRes.headers.get('upload-offset');
        const nextOffset = nextOffsetHeader ? Number.parseInt(nextOffsetHeader, 10) : end;
        offset = Number.isFinite(nextOffset) && nextOffset > offset ? nextOffset : end;
        lastChunkErr = null;
        break;
      } catch (err) {
        lastChunkErr = err;
        if (attempt < 3) {
          await new Promise((r) => setTimeout(r, 800 * attempt));
          // Consultar offset real en el servidor TUS para reanudar con exactitud
          try {
            const headRes = await fetchFn(uploadUrl, {
              method: 'HEAD',
              headers: {
                ...authHeaders,
                'Tus-Resumable': '1.0.0',
              },
            });
            if (headRes.ok) {
              const serverOffset =
                headRes.headers.get('Upload-Offset') || headRes.headers.get('upload-offset');
              if (serverOffset) {
                const parsedOffset = Number.parseInt(serverOffset, 10);
                if (Number.isFinite(parsedOffset) && parsedOffset >= 0) {
                  offset = parsedOffset;
                }
              }
            }
          } catch {
            // Reintentar con el offset conocido
          }
        }
      }
    }

    if (lastChunkErr) {
      throw lastChunkErr instanceof Error
        ? lastChunkErr
        : new Error('Fallo al transmitir fragmento TUS a Supabase Storage');
    }

    const pct = Math.min(100, Math.round((offset / file.size) * 100));
    onProgress?.({
      loadedBytes: offset,
      totalBytes: file.size,
      percentage: pct,
      mode: 'tus',
      chunkIndex,
      totalChunks,
    });
  }

  return { path, mode: 'tus' };
}

/**
 * Subida directa mediante URL firmada temporal (`uploadToSignedUrl`) sin pasar por Vercel.
 */
export async function uploadViaSignedUrl(
  options: SapStorageUploadOptions
): Promise<{ path: string; mode: SapStorageUploadMode }> {
  const { file, bucket, path, token, signedUrl, onProgress } = options;
  const fetchFn = options.fetchImpl ?? fetch;
  const contentType = resolveContentType(file);
  const allowUpsert = options.allowUpsert !== false;

  onProgress?.({
    loadedBytes: 0,
    totalBytes: file.size,
    percentage: 0,
    mode: 'signed-url',
    chunkIndex: 1,
    totalChunks: 1,
  });

  const client = getSupabaseBrowserClient();
  if (client && !options.fetchImpl) {
    const { error } = await client.storage.from(bucket).uploadToSignedUrl(path, token, file, {
      contentType,
      upsert: allowUpsert,
    });
    if (error) {
      throw new Error(`Error al subir a Supabase Storage: ${error.message}`);
    }
  } else if (signedUrl) {
    const putRes = await fetchFn(signedUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': contentType,
        'x-upsert': allowUpsert ? 'true' : 'false',
      },
      body: file,
    });
    if (!putRes.ok) {
      const text = await putRes.text().catch(() => '');
      throw new Error(`Error al subir con URL firmada (HTTP ${putRes.status}): ${text.slice(0, 160)}`);
    }
  } else {
    throw new Error('Cliente de Supabase Storage no disponible para subida firmada.');
  }

  onProgress?.({
    loadedBytes: file.size,
    totalBytes: file.size,
    percentage: 100,
    mode: 'signed-url',
    chunkIndex: 1,
    totalChunks: 1,
  });

  return { path, mode: 'signed-url' };
}

/**
 * Sube el archivo G985 directamente desde el navegador a Supabase Storage.
 * - Para archivos > 6 MB utiliza protocolo TUS reanudable (con fallback seguro a URL firmada).
 * - Para archivos <= 6 MB utiliza URL firmada temporal (`uploadToSignedUrl`).
 * Ningún byte del archivo pasa por funciones de Vercel.
 */
export async function uploadSapFileToStorage(
  options: SapStorageUploadOptions
): Promise<{ path: string; mode: SapStorageUploadMode }> {
  if (options.file.size > TUS_RESUMABLE_THRESHOLD_BYTES) {
    try {
      return await uploadViaTusResumable(options);
    } catch (tusError) {
      // Si el proxy de red corporativo bloquea PATCH TUS, hacer fallback a PUT con URL firmada
      console.warn('[sapStorageUpload] TUS falló, intentando URL firmada directa:', tusError);
      return await uploadViaSignedUrl(options);
    }
  }
  return await uploadViaSignedUrl(options);
}
