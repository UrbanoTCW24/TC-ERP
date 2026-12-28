/**
 * Presentación de errores de POST scan PX (sin deducir caja/slot que el servidor no envió).
 */

export type PxScanApiErrorCode =
  | 'DUPLICATE_IN_EQUIPMENT'
  | 'DUPLICATE_IN_RECEPTION'
  | 'DUPLICATE_IN_OTHER_GUIDE'
  | 'DUPLICATE_OPEN_OS'
  | 'SERIAL_BUSY'
  | 'BOX_BUSY'
  | 'CAPTURE_TIMEOUT'
  | 'DUPLICATE_SERIAL'
  | 'RPC_ERROR'
  | string;

export class ScanPxEquipmentApiError extends Error {
  readonly errorCode?: PxScanApiErrorCode;
  readonly requestId?: string;
  readonly serverMessage: string;

  constructor(params: { message: string; errorCode?: string; requestId?: string }) {
    super(params.message);
    this.name = 'ScanPxEquipmentApiError';
    this.serverMessage = params.message;
    this.errorCode = params.errorCode;
    this.requestId = params.requestId;
  }
}

export function formatPxScanSupportReference(params: {
  errorCode?: string;
  requestId?: string;
}): string {
  const parts: string[] = [];
  if (params.requestId) parts.push(`requestId=${params.requestId}`);
  if (params.errorCode) parts.push(`código=${params.errorCode}`);
  return parts.length > 0 ? parts.join(' · ') : '';
}

export function presentPxScanApiError(error: ScanPxEquipmentApiError): {
  title: string;
  description: string;
} {
  const code = String(error.errorCode || '').toUpperCase();
  const ref = formatPxScanSupportReference({
    errorCode: error.errorCode,
    requestId: error.requestId,
  });
  const refSuffix = ref ? ` Ref. soporte: ${ref}.` : '';

  const titleByCode: Record<string, string> = {
    DUPLICATE_IN_EQUIPMENT: 'Duplicado en el mismo equipo',
    DUPLICATE_IN_RECEPTION: 'Duplicado en esta recepción',
    DUPLICATE_IN_OTHER_GUIDE: 'Duplicado en otra guía',
    DUPLICATE_OPEN_OS: 'Serie con orden de servicio abierta',
    SAP_NOT_REGISTERED: 'Serie no encontrada en SAP G985',
    SAP_SOURCE_UNAVAILABLE: 'Inventario SAP G985 no disponible',
  };

  const title = titleByCode[code] ?? 'No se pudo capturar el equipo';
  const body = error.serverMessage.trim() || error.message;

  return {
    title,
    description: `${body}${refSuffix}`,
  };
}