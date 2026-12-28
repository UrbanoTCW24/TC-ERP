/**
 * Casos sintéticos de presentación de errores classify (QA aislado / CI).
 * Referencia operativa: ZTEATV41201994574
 */
import {
  humanizeClassifySkipError,
  formatClassifySupportReference,
} from '../../src/modules/sap-transfer/client/classifySkipErrorPresentation';

const CORR = 'isolated-qa:ZTEATV41201994574';

const cases = [
  {
    name: 'OS activa (ACTIVE_MAIN_SERIAL_RACE)',
    skip: {
      main_serial: 'ZTEATV41201994574',
      code: 'ACTIVE_MAIN_SERIAL_RACE',
      active_os: 'TC-83916',
      active_status: 'INGRESADO',
      error:
        'Serie duplicada: ZTEATV41201994574 ya está registrada con la orden TC-83916 (estado INGRESADO).',
    },
  },
  {
    name: 'Duplicado en lote',
    skip: {
      main_serial: 'ZTEATV41201994574',
      code: 'BATCH_DUPLICATE_MAIN',
      error: 'Serie duplicada: ZTEATV41201994574 está repetida en este mismo lote.',
    },
  },
  {
    name: 'Serie secundaria PARTIAL_SERIAL_MATCH',
    skip: {
      main_serial: 'MAIN001',
      serial: 'ZTEATV41201994574',
      code: 'PARTIAL_SERIAL_MATCH',
      active_os: 'TC-70001',
      active_status: 'INGRESADO',
      error: 'La serie ZTEATV41201994574 pertenece a otra identidad de equipo activa.',
    },
  },
  {
    name: 'Sin detalle RPC',
    skip: { main_serial: 'ZTEATV41201994574' },
  },
] as const;

let failed = 0;
for (const c of cases) {
  const out = humanizeClassifySkipError(c.skip, { correlationId: CORR });
  const ref = formatClassifySupportReference(out.diagnostic);
  console.log(`\n=== ${c.name} ===`);
  console.log('title:', out.title);
  console.log('description:', out.description);
  console.log('diagnostic:', JSON.stringify(out.diagnostic));
  if (c.name === 'Serie secundaria PARTIAL_SERIAL_MATCH' && String(out.diagnostic.serialSlot) === 'S2-S4') {
    console.error('FAIL: no debe afirmar S2-S4 sin payload exacto');
    failed += 1;
  }
  console.log('support:', ref);
  if (c.name === 'Sin detalle RPC' && /orden de servicio abierta/i.test(out.description)) {
    console.error('FAIL: no debe inventar OS abierta');
    failed += 1;
  }
}

if (failed > 0) {
  process.exit(1);
}
console.log('\nPASS classify-error-presentation-isolated');