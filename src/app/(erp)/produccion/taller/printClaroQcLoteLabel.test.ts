import { describe, expect, it } from 'vitest';
import {
  formatClaroLoteStamp,
  formatClaroLoteValueLine,
  resolveClaroBarcodeKind,
  resolveClaroLoteTreatment,
  resolveCmMacForClaroLabel,
  resolveSapBarcodeSerial,
} from './printClaroQcLoteLabel';

describe('printClaroQcLoteLabel', () => {
  it('arma ST-CLARO-RP o RC según historial taller', () => {
    expect(resolveClaroLoteTreatment({ passed_repair: true, passed_reacond: false })).toBe('RP');
    expect(formatClaroLoteStamp('RP')).toBe('ST-CLARO-RP');
    expect(resolveClaroLoteTreatment({ passed_repair: false, passed_reacond: true })).toBe('RC');
    expect(formatClaroLoteStamp('RC')).toBe('ST-CLARO-RC');
    expect(resolveClaroLoteTreatment({ passed_repair: true, passed_reacond: true })).toBe('RP');
    expect(
      resolveClaroLoteTreatment({
        passed_repair: false,
        passed_reacond: false,
        current_repairs: ['rep-1'],
      }),
    ).toBe('RP');
    expect(
      resolveClaroLoteTreatment({
        passed_repair: false,
        reparacionLabel: 'CAMBIO FUENTE',
      }),
    ).toBe('RP');
  });

  it('toma CM MAC con separadores o 12 dígitos (no series SAP hex)', () => {
    expect(resolveCmMacForClaroLabel(['48:7d:2b:aa:bb:cc', 'C42795C22710'])).toBe('487D2BAABBCC');
    expect(resolveCmMacForClaroLabel(['C42795C22710', '001122334455'])).toBe('001122334455');
  });

  it('prioriza serie con Validado SAP para barcode', () => {
    const serial = resolveSapBarcodeSerial({
      sn: 'S1MAIN',
      all_sns: ['AA11BB22CC33', 'C42795C22710', 'S1MAIN'],
      series_sap_by_sn: {
        C42795C22710: 'Validado SAP',
        S1MAIN: 'Sin Coincidencia',
      },
    });
    expect(serial).toBe('C42795C22710');
  });

  it('clasifica SN vs CM bajo el barcode', () => {
    expect(resolveClaroBarcodeKind('48575443A4B8ADAC', '')).toBe('SN');
    expect(resolveClaroBarcodeKind('487D2BAABBCC', '487D2BAABBCC')).toBe('CM');
    expect(resolveClaroBarcodeKind('001122334455', '')).toBe('CM');
    expect(formatClaroLoteValueLine('SN', '48575443A4B8ADAC')).toBe('SERIE: 48575443A4B8ADAC');
    expect(formatClaroLoteValueLine('CM', '487D2BAABBCC')).toBe('CM: 487D2BAABBCC');
  });
});