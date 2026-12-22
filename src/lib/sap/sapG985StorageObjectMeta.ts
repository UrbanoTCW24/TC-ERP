import type { SupabaseClient } from '@supabase/supabase-js';
import { BusinessException } from '@/shared/errors/Exceptions';

type StorageObjectRow = {
  metadata: { size?: number } | null;
};

function parseStoredSize(metadata: StorageObjectRow['metadata']): number | null {
  if (!metadata || typeof metadata !== 'object') return null;
  const size = metadata.size;
  return typeof size === 'number' && Number.isFinite(size) && size >= 0 ? size : null;
}

/**
 * Tamaño del objeto en Storage sin descargar el archivo (metadata en storage.objects).
 */
export async function getSapStorageObjectByteSize(
  supabase: SupabaseClient,
  bucket: string,
  path: string
): Promise<number> {
  const { data, error } = await supabase
    .schema('storage')
    .from('objects')
    .select('metadata')
    .eq('bucket_id', bucket)
    .eq('name', path)
    .maybeSingle();

  if (!error && data) {
    const size = parseStoredSize((data as StorageObjectRow).metadata);
    if (size != null) return size;
  }

  const parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
  const leaf = path.includes('/') ? path.slice(path.lastIndexOf('/') + 1) : path;
  const { data: listed, error: listErr } = await supabase.storage.from(bucket).list(parent, {
    limit: 100,
    search: leaf,
  });
  if (listErr || !listed?.length) {
    throw new BusinessException(
      `No se encontró el archivo en Supabase Storage (${path}): ${listErr?.message || 'objeto no encontrado'}`
    );
  }
  const entry = listed.find((o) => o.name === leaf) ?? listed[0];
  const metaSize = parseStoredSize(
    entry.metadata as StorageObjectRow['metadata']
  );
  if (metaSize != null) return metaSize;
  if (typeof entry.metadata === 'object' && entry.metadata && 'size' in entry.metadata) {
    const fallback = Number((entry.metadata as { size: unknown }).size);
    if (Number.isFinite(fallback) && fallback >= 0) return fallback;
  }
  throw new BusinessException(
    `No se pudo leer el tamaño almacenado del objeto ${path} en Storage.`
  );
}