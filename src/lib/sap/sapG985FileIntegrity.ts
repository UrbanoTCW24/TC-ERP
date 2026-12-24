import { createHash } from 'crypto';
import { ValidationException } from '@/shared/errors/Exceptions';
import { SAP_G985_STORAGE_MAX_BYTES } from '@/lib/sap/sapUploadLimits';

const ZIP_LOCAL = 0x04034b50;
const ZIP_CENTRAL = 0x02014b50;
const ZIP_EOCD = 0x06054b50;
const MAX_ZIP_ENTRIES = 4_000;
const MAX_UNCOMPRESSED_BYTES = 400 * 1024 * 1024;
const MAX_COMPRESSION_RATIO = 100;

export type SapG985IntegrityResult = {
  format: 'xlsx';
  size: number;
  uncompressedBytes: number;
  entryCount: number;
};

function readU16(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function readU32(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  );
}

function findEocdOffset(bytes: Uint8Array): number {
  const min = Math.max(0, bytes.length - 22 - 65_535);
  for (let i = bytes.length - 22; i >= min; i--) {
    if (readU32(bytes, i) === ZIP_EOCD) return i;
  }
  return -1;
}

export async function sha256HexFromBytes(bytes: Uint8Array): Promise<string> {
  return createHash('sha256').update(bytes).digest('hex');
}

export function assertSapG985UploadBytes(params: {
  fileName: string;
  bytes: Uint8Array;
  declaredSize: number;
}): SapG985IntegrityResult {
  const lower = params.fileName.toLowerCase();
  if (!lower.endsWith('.xlsx')) {
    throw new ValidationException('Formato no permitido. El flujo G985 v1 acepta únicamente .xlsx.');
  }
  if (params.bytes.byteLength <= 0) {
    throw new ValidationException('El archivo seleccionado está vacío.');
  }
  if (params.bytes.byteLength > SAP_G985_STORAGE_MAX_BYTES) {
    throw new ValidationException('Archivo demasiado grande. Máximo permitido: 50 MB.');
  }
  if (params.declaredSize !== params.bytes.byteLength) {
    throw new ValidationException(
      `El tamaño en Storage (${params.bytes.byteLength}) no coincide con el declarado (${params.declaredSize}).`
    );
  }
  if (params.bytes.byteLength < 4 || readU32(params.bytes, 0) !== ZIP_LOCAL) {
    throw new ValidationException('Archivo corrupto o formato no permitido: se esperaba un XLSX (ZIP).');
  }

  const eocd = findEocdOffset(params.bytes);
  if (eocd < 0) {
    throw new ValidationException('Archivo corrupto: no se encontró el directorio ZIP.');
  }

  const entryCount = readU16(params.bytes, eocd + 10);
  const centralSize = readU32(params.bytes, eocd + 12);
  const centralOffset = readU32(params.bytes, eocd + 16);
  if (entryCount <= 0 || entryCount > MAX_ZIP_ENTRIES) {
    throw new ValidationException('Archivo ZIP con cantidad de entradas no permitida.');
  }
  if (centralOffset + centralSize > params.bytes.byteLength) {
    throw new ValidationException('Archivo corrupto: directorio ZIP fuera de rango.');
  }

  let cursor = centralOffset;
  let uncompressedBytes = 0;
  let compressedBytes = 0;
  for (let i = 0; i < entryCount; i++) {
    if (cursor + 46 > params.bytes.byteLength || readU32(params.bytes, cursor) !== ZIP_CENTRAL) {
      throw new ValidationException('Archivo corrupto: entrada ZIP inválida.');
    }
    const compressed = readU32(params.bytes, cursor + 20);
    const uncompressed = readU32(params.bytes, cursor + 24);
    const nameLen = readU16(params.bytes, cursor + 28);
    const extraLen = readU16(params.bytes, cursor + 30);
    const commentLen = readU16(params.bytes, cursor + 32);
    compressedBytes += compressed;
    uncompressedBytes += uncompressed;
    cursor += 46 + nameLen + extraLen + commentLen;
  }

  if (uncompressedBytes > MAX_UNCOMPRESSED_BYTES) {
    throw new ValidationException('El XLSX se expande por encima del límite de seguridad.');
  }
  const ratioBase = Math.max(compressedBytes, 1);
  if (uncompressedBytes / ratioBase > MAX_COMPRESSION_RATIO) {
    throw new ValidationException('El archivo ZIP tiene una tasa de compresión anómala.');
  }

  return {
    format: 'xlsx',
    size: params.bytes.byteLength,
    uncompressedBytes,
    entryCount,
  };
}
