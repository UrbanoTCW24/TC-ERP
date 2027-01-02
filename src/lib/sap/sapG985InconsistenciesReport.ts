import * as XLSX from 'xlsx';

export type SapG985InconsistencyRow = {
  serial_raw: string;
  serial_normalized: string;
  excel_row_number: number;
  material: string | null;
  material_text: string | null;
  centro: string | null;
  almacen: string | null;
  lote: string | null;
  lote_stock: string | null;
  valuation: string | null;
  status_sap: string | null;
  inconsistency_type: string;
  reconciliation_status: string;
  previous_value: unknown;
  file_name: string | null;
  file_hash: string | null;
};

export type SapG985ReportJobSummary = {
  id: string;
  file_name: string;
  file_hash: string;
  status: string;
  total_rows: number;
  unique_serials: number;
  processed_serials_count: number;
  conflict_serials_count: number;
  equivalent_duplicate_rows: number;
  matched_series_count: number;
  unmatched_series_count: number;
  validados_count: number;
  duration_ms: number | null;
  usuario_nombre: string;
  created_at: string;
  completed_at: string | null;
};

function variantSheetRow(row: SapG985InconsistencyRow) {
  return {
    'Serie original': row.serial_raw,
    'Serie normalizada': row.serial_normalized,
    'Fila Excel': row.excel_row_number,
    Material: row.material ?? '',
    'Texto material': row.material_text ?? '',
    Centro: row.centro ?? '',
    Almacén: row.almacen ?? '',
    Lote: row.lote ?? '',
    'Lote de stock': row.lote_stock ?? '',
    Valoración: row.valuation ?? '',
    'Status SAP': row.status_sap ?? '',
    Tipo: row.inconsistency_type,
    'Estado conciliación': row.reconciliation_status,
    'Valor previo inventario': row.previous_value ? JSON.stringify(row.previous_value) : '',
  };
}

export function buildSapG985InconsistenciesWorkbook(
  job: SapG985ReportJobSummary,
  rows: SapG985InconsistencyRow[]
): Buffer {
  const conflicts = rows.filter((r) => r.inconsistency_type !== 'DUPLICADO_EQUIVALENTE');
  const material = conflicts.filter(
    (r) =>
      r.inconsistency_type === 'CONFLICTO_MATERIAL' ||
      r.inconsistency_type === 'CONFLICTO_MATERIAL_VALORACION'
  );
  const valuation = conflicts.filter(
    (r) =>
      r.inconsistency_type === 'CONFLICTO_VALORACION' ||
      r.inconsistency_type === 'CONFLICTO_MATERIAL_VALORACION'
  );
  const equivalents = rows.filter((r) => r.inconsistency_type === 'DUPLICADO_EQUIVALENTE');

  const wb = XLSX.utils.book_new();
  const summary = XLSX.utils.json_to_sheet([
    {
      'Job ID': job.id,
      Archivo: job.file_name,
      'SHA-256': job.file_hash,
      Estado: job.status,
      Usuario: job.usuario_nombre,
      'Filas leídas': job.total_rows,
      'Series válidas': job.unique_serials,
      'Series procesadas': job.processed_serials_count || job.unique_serials,
      'Series en conflicto': job.conflict_serials_count,
      'Series longitud inválida': rows.filter((r) => r.inconsistency_type === 'LONGITUD_INVALIDA')
        .length,
      'Duplicados equivalentes (filas extra)': job.equivalent_duplicate_rows,
      'Series encontradas en TC-ERP': job.matched_series_count,
      'Series no encontradas': job.unmatched_series_count,
      'Equipos validados': job.validados_count,
      'Duración ms': job.duration_ms ?? '',
      Creado: job.created_at,
      Completado: job.completed_at ?? '',
    },
  ]);
  XLSX.utils.book_append_sheet(wb, summary, 'Resumen');
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(material.map(variantSheetRow)),
    'Conflictos material'
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(valuation.map(variantSheetRow)),
    'Conflictos valoracion'
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(equivalents.map(variantSheetRow)),
    'Duplicados equivalentes'
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(conflicts.map(variantSheetRow)),
    'Registros originales'
  );
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}
