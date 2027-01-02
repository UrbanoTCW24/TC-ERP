import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { buildSapG985InconsistenciesWorkbook } from './sapG985InconsistenciesReport';

describe('T08 reporte Excel inconsistencias G985', () => {
  it('genera 5 hojas con conflictos y duplicados', () => {
    const buffer = buildSapG985InconsistenciesWorkbook(
      {
        id: 'job-1',
        file_name: 'G985.xlsx',
        file_hash: 'abc',
        status: 'completed_with_observations',
        total_rows: 10,
        unique_serials: 8,
        processed_serials_count: 8,
        conflict_serials_count: 1,
        equivalent_duplicate_rows: 1,
        matched_series_count: 3,
        unmatched_series_count: 5,
        validados_count: 3,
        duration_ms: 1200,
        usuario_nombre: 'QA',
        created_at: '2026-12-29T00:00:00.000Z',
        completed_at: '2026-12-29T00:01:00.000Z',
      },
      [
        {
          serial_raw: 'ABC123',
          serial_normalized: 'ABC123',
          excel_row_number: 2,
          material: '1005749',
          material_text: 'QA',
          centro: 'G985',
          almacen: 'G000',
          lote: 'VALORADO',
          lote_stock: 'VALORADO',
          valuation: 'VALORADO',
          status_sap: 'ALMA',
          inconsistency_type: 'CONFLICTO_VALORACION',
          reconciliation_status: 'pending',
          previous_value: { material: '1005749', valuation: 'VALORADO' },
          file_name: 'G985.xlsx',
          file_hash: 'abc',
        },
        {
          serial_raw: 'ABC123',
          serial_normalized: 'ABC123',
          excel_row_number: 3,
          material: '1005749',
          material_text: 'QA',
          centro: 'G985',
          almacen: 'G000',
          lote: 'NOVALORAD',
          lote_stock: 'NOVALORAD',
          valuation: 'NOVALORAD',
          status_sap: 'ALMA',
          inconsistency_type: 'CONFLICTO_VALORACION',
          reconciliation_status: 'pending',
          previous_value: null,
          file_name: 'G985.xlsx',
          file_hash: 'abc',
        },
        {
          serial_raw: 'DUP1',
          serial_normalized: 'DUP1',
          excel_row_number: 4,
          material: '1005749',
          material_text: 'QA',
          centro: 'G985',
          almacen: 'G000',
          lote: 'VALORADO',
          lote_stock: 'VALORADO',
          valuation: 'VALORADO',
          status_sap: 'ALMA',
          inconsistency_type: 'DUPLICADO_EQUIVALENTE',
          reconciliation_status: 'pending',
          previous_value: null,
          file_name: 'G985.xlsx',
          file_hash: 'abc',
        },
        {
          serial_raw: '0'.repeat(83),
          serial_normalized: '0'.repeat(83),
          excel_row_number: 10,
          material: '1005749',
          material_text: 'QA',
          centro: 'G985',
          almacen: 'G000',
          lote: 'VALORADO',
          lote_stock: 'VALORADO',
          valuation: 'VALORADO',
          status_sap: 'ALMA',
          inconsistency_type: 'LONGITUD_INVALIDA',
          reconciliation_status: 'pending',
          previous_value: null,
          file_name: 'G985.xlsx',
          file_hash: 'abc',
        },
      ]
    );
    const wb = XLSX.read(buffer, { type: 'buffer' });
    expect(wb.SheetNames).toEqual([
      'Resumen',
      'Conflictos material',
      'Conflictos valoracion',
      'Duplicados equivalentes',
      'Registros originales',
    ]);
    const originals = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['Registros originales']);
    expect(originals).toHaveLength(3);
    expect(originals.map((r) => r['Fila Excel'])).toEqual([2, 3, 10]);
    expect(originals.some((r) => r['Tipo'] === 'LONGITUD_INVALIDA')).toBe(true);
  });
});
