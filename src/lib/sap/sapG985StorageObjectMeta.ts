import type { SupabaseClient } from '@supabase/supabase-js';
import { BusinessException, ValidationException } from '@/shared/errors/Exceptions';

type StorageObjectRow = {
  metadata: { size?: number } | null;
};

function parseStoredSize(metadata: StorageObjectRow['metadata']): number | null {
  if (!metadata || typeof metadata !== 'object') return null;
  const size = metadata.size;
  return typeof size === 'number' && Number.isFinite(size) && size >= 0 ? size : null;
}

/**
 * Un job solo debe tener un objeto Storage (ruta acordada en prepare). Mitiga TUS con objectName manipulado.
 */
export async function assertSapJobStorageFolderMatchesExpected(
  supabase: SupabaseClient,
  bucket: string,
  storagePath: string,
  userId: string,
  jobId: string
): Promise<void> {
  const folder = `${userId}/${jobId}`;
  const expectedLeaf = storagePath.includes('/')
    ? storagePath.slice(storagePath.lastIndexOf('/') + 1)
    : storagePath;
  if (!storagePath.startsWith(`${folder}/`)) {
    throw new BusinessException('La ruta de Storage no coincide con el job.');
  }
  const { data, error } = await supabase.storage.from(bucket).list(folder, { limit: 50 });
  if (error) {
    throw new BusinessException(`No se pudo listar Storage del job: ${error.message}`);
  }
  const names = (data ?? [])
    .map((e) => e.name)
    .filter((n): n is string => typeof n === 'string' && n.length > 0);
  if (names.length !== 1 || names[0] !== expectedLeaf) {
    throw new ValidationException(
      `Storage del job contiene [${names.join(', ') || '(vacío)'}]; se esperaba únicamente ${expectedLeaf}.`
    );
  }
}

const XLSX_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

/** Elimina todos los objetos del prefijo del job (rollback ante transferencia inválida). */
export async function purgeSapJobStorageFolder(
  supabase: SupabaseClient,
  bucket: string,
  userId: string,
  jobId: string
): Promise<void> {
  const folder = `${userId}/${jobId}`;
  const { data, error } = await supabase.storage.from(bucket).list(folder, { limit: 100 });
  if (error || !data?.length) return;
  const paths = data
    .map((e) => e.name)
    .filter((n): n is string => typeof n === 'string' && n.length > 0)
    .map((name) => `${folder}/${name}`);
  if (paths.length) {
    await supabase.storage.from(bucket).remove(paths);
  }
}

/** Lee solo los primeros bytes vía URL firmada (sin descargar el G985 completo en confirm). */
export async function assertSapStorageObjectXlsxMagic(
  supabase: SupabaseClient,
  bucket: string,
  path: string,
  fileName: string
): Promise<void> {
  const lower = fileName.toLowerCase();
  if (!lower.endsWith('.xlsx') && !lower.endsWith('.xls')) {
    return;
  }
  const { data: signed, error } = await supabase.storage.from(bucket).createSignedUrl(path, 120);
  if (error || !signed?.signedUrl) {
    throw new BusinessException(
      `No se pudo firmar lectura parcial del objeto Storage: ${error?.message || 'sin URL'}`
    );
  }
  const head = await fetch(signed.signedUrl, { headers: { Range: 'bytes=0-3' } });
  if (!head.ok) {
    throw new BusinessException(
      `No se pudo leer cabecera del archivo en Storage (${head.status}).`
    );
  }
  const buf = Buffer.from(await head.arrayBuffer());
  if (buf.length < 4 || !buf.subarray(0, 4).equals(XLSX_MAGIC)) {
    throw new ValidationException(
      'El objeto en Storage no parece un XLSX válido (cabecera ZIP/OpenXML incorrecta).'
    );
  }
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

export type SapG985StorageTransferInspect =
  | { state: 'absent' }
  | { state: 'partial'; storedSize: number }
  | { state: 'ready'; storedSize: number };

/**
 * Inspecciona Storage para reanudación G985 sin reautorizar TUS si el objeto ya está completo.
 */
export async function inspectSapG985StorageTransfer(
  supabase: SupabaseClient,
  params: {
    bucket: string;
    storagePath: string;
    expectedSize: number;
    fileName: string;
    userId: string;
    jobId: string;
  }
): Promise<SapG985StorageTransferInspect> {
  let storedSize: number;
  try {
    storedSize = await getSapStorageObjectByteSize(
      supabase,
      params.bucket,
      params.storagePath
    );
  } catch (err) {
    if (err instanceof BusinessException && /no se encontró|objeto no encontrado/i.test(err.message)) {
      return { state: 'absent' };
    }
    throw err;
  }

  if (storedSize < params.expectedSize) {
    return { state: 'partial', storedSize };
  }
  if (storedSize > params.expectedSize) {
    throw new ValidationException(
      `El objeto en Storage (${storedSize} bytes) supera el tamaño declarado del job (${params.expectedSize} bytes).`
    );
  }

  await assertSapJobStorageFolderMatchesExpected(
    supabase,
    params.bucket,
    params.storagePath,
    params.userId,
    params.jobId
  );
  await assertSapStorageObjectXlsxMagic(
    supabase,
    params.bucket,
    params.storagePath,
    params.fileName
  );

  return { state: 'ready', storedSize };
}

export function sapG985StorageResumeUserMessage(code: string): string {
  switch (code) {
    case 'TRANSFER_ALREADY_IN_STORAGE':
      return 'El archivo ya está en Storage con el tamaño correcto. Se confirmará la transferencia sin volver a subir.';
    case 'TRANSFER_PARTIAL_IN_STORAGE':
      return 'Hay una transferencia incompleta en Storage. Contacte soporte; no se sobrescribe el archivo existente.';
    case 'STORAGE_OBJECT_EXISTS':
      return 'El archivo G985 ya existe en Storage para este job. Use confirmar transferencia en lugar de una nueva subida.';
    default:
      return code;
  }
}