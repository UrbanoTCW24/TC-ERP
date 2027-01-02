import type { SupabaseClient } from '@supabase/supabase-js';
import type { SapSerialConflictVariant } from '@/lib/sap/parseSapUploadFile';
import { BusinessException } from '@/shared/errors/Exceptions';

export type SapG985InconsistencyInsert = {
  job_id: string;
  file_name: string;
  file_hash: string;
  serial_raw: string;
  serial_normalized: string;
  excel_row_number: number;
  material: string;
  material_text: string;
  centro: string;
  almacen: string;
  lote: string;
  lote_stock: string;
  valuation: string;
  status_sap: string;
  inconsistency_type: SapSerialConflictVariant['inconsistencyType'];
  reconciliation_status: 'pending';
};

const INSERT_BATCH = 500;

export function isSapImportJobTerminalSuccess(status: string): boolean {
  return status === 'completed' || status === 'completed_with_observations';
}

export function mapVariantToInconsistencyRow(
  jobId: string,
  fileName: string,
  fileHash: string,
  variant: SapSerialConflictVariant
): SapG985InconsistencyInsert {
  return {
    job_id: jobId,
    file_name: fileName,
    file_hash: fileHash,
    serial_raw: variant.serialRaw,
    serial_normalized: variant.serialNormalized,
    excel_row_number: variant.excelRowNumber,
    material: variant.material,
    material_text: variant.materialText,
    centro: variant.centro,
    almacen: variant.almacen,
    lote: variant.lote,
    lote_stock: variant.loteStock,
    valuation: variant.valuation,
    status_sap: variant.statusSap,
    inconsistency_type: variant.inconsistencyType,
    reconciliation_status: 'pending',
  };
}

/** Persistencia idempotente: UNIQUE (job_id, serial, excel_row). Reintento no duplica. */
export async function persistSapG985ImportInconsistencies(
  supabase: SupabaseClient,
  params: {
    jobId: string;
    fileName: string;
    fileHash: string;
    conflictVariants: SapSerialConflictVariant[];
    equivalentDuplicateVariants: SapSerialConflictVariant[];
    invalidLengthVariants?: SapSerialConflictVariant[];
  }
): Promise<void> {
  const rows = [
    ...params.conflictVariants,
    ...params.equivalentDuplicateVariants,
    ...(params.invalidLengthVariants ?? []),
  ].map((v) =>
    mapVariantToInconsistencyRow(params.jobId, params.fileName, params.fileHash, v)
  );
  if (rows.length === 0) return;

  for (let i = 0; i < rows.length; i += INSERT_BATCH) {
    const chunk = rows.slice(i, i + INSERT_BATCH);
    const { error } = await supabase.from('sap_g985_import_inconsistencies').upsert(chunk, {
      onConflict: 'job_id,serial_normalized,excel_row_number',
      ignoreDuplicates: true,
    });
    if (error) {
      throw new BusinessException(
        `No se pudieron persistir inconsistencias SAP: ${error.message}`
      );
    }
  }
}
