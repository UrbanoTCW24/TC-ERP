import { describe, expect, it } from 'vitest';
import { BusinessException } from '@/shared/errors/Exceptions';
import { mapWorkshopOperateRpcError } from './workshopOperateRpcErrors';

describe('mapWorkshopOperateRpcError', () => {
  it('mapea TRANSITION_NOT_ALLOWED a BusinessException', () => {
    const err = mapWorkshopOperateRpcError(
      'TRANSITION_NOT_ALLOWED: "reacondicionado" no aplica',
    );
    expect(err).toBeInstanceOf(BusinessException);
    expect(err.message).toMatch(/TRANSITION_NOT_ALLOWED/);
  });

  it('mapea CONFLICT y FORBIDDEN a BusinessException', () => {
    expect(mapWorkshopOperateRpcError('CONFLICT: estado')).toBeInstanceOf(BusinessException);
    expect(mapWorkshopOperateRpcError('FORBIDDEN: insufficient role')).toBeInstanceOf(
      BusinessException,
    );
  });

  it('mapea PREDIAG_REQUIRED_CAC a BusinessException accionable', () => {
    const err = mapWorkshopOperateRpcError(
      'PREDIAG_REQUIRED_CAC: Serie ABC123: complete el prediagnóstico en Backoffice → Pre-diagnóstico antes de ingresar a Bodega.',
    );
    expect(err).toBeInstanceOf(BusinessException);
    expect(err.message).toMatch(/prediagnóstico/i);
    expect(err.message).not.toMatch(/PREDIAG_REQUIRED/);
  });

  it('mapea errores genéricos a BusinessException con mensaje', () => {
    const err = mapWorkshopOperateRpcError('connection reset');
    expect(err).toBeInstanceOf(BusinessException);
    expect(err.message).toMatch(/connection reset/);
  });
});
