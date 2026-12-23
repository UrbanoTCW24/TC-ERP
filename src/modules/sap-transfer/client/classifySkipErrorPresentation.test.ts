import { describe, expect, it } from 'vitest';
import {
  buildClassifyErrorDiagnostic,
  formatClassifySupportReference,
  humanizeClassifySkipError,
} from './classifySkipErrorPresentation';

const CORR = 'recep-111:u1';

describe('humanizeClassifySkipError (sintético QA)', () => {
  it('OS activa real: conserva código, serie S1, OS y correlación', () => {
    const skip = {
      main_serial: 'ZTEATV41201994574',
      code: 'ACTIVE_MAIN_SERIAL_RACE',
      active_os: 'TC-83916',
      active_status: 'INGRESADO',
      error:
        'Serie duplicada: ZTEATV41201994574 ya está registrada con la orden TC-83916 (estado INGRESADO). No se puede ingresar de nuevo hasta cerrar o despachar ese ciclo.',
    };
    const out = humanizeClassifySkipError(skip, { correlationId: CORR });
    expect(out.title).toBe('Serie ya registrada en TC');
    expect(out.description).toMatch(/ZTEATV41201994574/);
    expect(out.description).toMatch(/TC-83916/);
    expect(out.description).toMatch(/S1 \(principal\)/);
    expect(out.description).toMatch(/Ref\. soporte:/);
    expect(out.diagnostic.code).toBe('ACTIVE_MAIN_SERIAL_RACE');
    expect(out.diagnostic.correlationId).toBe(CORR);
    expect(formatClassifySupportReference(out.diagnostic)).toMatch(/corr=recep-111:u1/);
  });

  it('duplicado interno de lote', () => {
    const out = humanizeClassifySkipError(
      {
        main_serial: 'ZTEATV41201994574',
        code: 'BATCH_DUPLICATE_MAIN',
        error: 'Serie duplicada: ZTEATV41201994574 está repetida en este mismo lote.',
      },
      { correlationId: CORR },
    );
    expect(out.title).toBe('Duplicado en el mismo lote');
    expect(out.description).toMatch(/ZTEATV41201994574/);
    expect(out.description).not.toMatch(/orden de servicio abierta en el sistema/i);
  });

  it('conflicto en serie secundaria (S2–S4)', () => {
    const out = humanizeClassifySkipError(
      {
        main_serial: 'MAINONT001',
        serial: 'ZTEATV41201994574',
        code: 'PARTIAL_SERIAL_MATCH',
        active_os: 'TC-70001',
        active_status: 'INGRESADO',
        error: 'La serie ZTEATV41201994574 pertenece a otra identidad de equipo activa.',
      },
      { correlationId: CORR },
    );
    expect(out.title).toBe('Conflicto de identidad S1–S4');
    expect(out.description).toMatch(/ZTEATV41201994574/);
    expect(out.diagnostic.isSecondarySerialConflict).toBe(true);
    expect(out.diagnostic.serialSlot).toBeUndefined();
    expect(out.diagnostic.conflictingSerial).toBe('ZTEATV41201994574');
    expect(out.description).toMatch(/TC-70001/);
  });

  it('sin detalle del RPC: mensaje neutral, sin inventar OS abierta', () => {
    const out = humanizeClassifySkipError(
      { main_serial: 'ZTEATV41201994574' },
      { correlationId: CORR },
    );
    expect(out.title).toBe('No se pudo clasificar');
    expect(out.description).toMatch(/No se recibió detalle del servidor/);
    expect(out.description).not.toMatch(/orden de servicio abierta/i);
    expect(out.description).toMatch(/corr=recep-111:u1/);
  });

  it('SERIAL_ACTIVE_CONFLICT usa SQLERRM sin prefijo fabricado', () => {
    const out = humanizeClassifySkipError({
      main_serial: 'SN-A',
      serial: 'SN-A',
      code: 'SERIAL_ACTIVE_CONFLICT',
      error: 'La serie SN-A ya posee una Orden de Servicio activa.',
    });
    expect(out.title).toBe('Serie ya registrada en TC');
    expect(out.diagnostic.code).toBe('SERIAL_ACTIVE_CONFLICT');
  });

  it('classifies OS_NUMBER_COLLISION as technical numbering error without attributing duplicate to CAC', () => {
    const out = humanizeClassifySkipError(
      {
        main_serial: 'ZTEATV45503069491',
        code: 'OS_NUMBER_COLLISION',
        error_category: 'technical_numbering',
        is_technical_error: true,
        constraint_name: 'uq_service_orders_os_label',
        error: 'Error técnico en la numeración de órdenes de servicio.',
      },
      { correlationId: 'corr-g3-num' },
    );
    expect(out.title).toBe('Error técnico de numeración de OS');
    expect(out.isDuplicate).toBe(false);
    expect(out.diagnostic.isTechnicalError).toBe(true);
    expect(out.description).toContain('corr=corr-g3-num');
    expect(out.description).toContain('código=OS_NUMBER_COLLISION');
    expect(out.description).not.toContain('uq_service_orders_os_label');
  });

  it('classifies CONCURRENT_CLASSIFICATION and UNEXPECTED_UNIQUE_VIOLATION as technical errors', () => {
    const conc = humanizeClassifySkipError(
      {
        main_serial: '48575443AC394CA8',
        code: 'CONCURRENT_CLASSIFICATION',
        is_technical_error: true,
      },
      { correlationId: 'corr-g3-conc' },
    );
    expect(conc.title).toBe('Conflicto concurrente de clasificación');
    expect(conc.isDuplicate).toBe(false);
    expect(conc.diagnostic.isTechnicalError).toBe(true);

    const unk = humanizeClassifySkipError(
      {
        main_serial: '48575443AC394CA8',
        code: 'UNEXPECTED_UNIQUE_VIOLATION',
        is_technical_error: true,
      },
      { correlationId: 'corr-g3-unk' },
    );
    expect(unk.title).toBe('Error técnico de integridad');
    expect(unk.isDuplicate).toBe(false);
    expect(unk.diagnostic.isTechnicalError).toBe(true);
  });

  it('classifies ACTIVE_MAIN_SERIAL_CONFLICT and ACTIVE_SERIES_CONFLICT as operational active OS conflicts', () => {
    const mainConflict = humanizeClassifySkipError({
      main_serial: 'ZTEATV45503069491',
      code: 'ACTIVE_MAIN_SERIAL_CONFLICT',
      active_os: 'TC-100000',
      active_status: 'INGRESADO',
    });
    expect(mainConflict.title).toBe('Serie ya registrada en TC');
    expect(mainConflict.isDuplicate).toBe(true);
    expect(mainConflict.diagnostic.isTechnicalError).toBeUndefined();
    expect(mainConflict.description).toContain('TC-100000');

    const seriesConflict = humanizeClassifySkipError({
      main_serial: '48575443AC394CA8',
      serial: 'SEC-01',
      code: 'ACTIVE_SERIES_CONFLICT',
      active_os: 'TC-100001',
      active_status: 'EN_TALLER',
    });
    expect(seriesConflict.title).toBe('Serie ya registrada en TC');
    expect(seriesConflict.isDuplicate).toBe(true);
    expect(seriesConflict.description).toContain('TC-100001');
  });
});