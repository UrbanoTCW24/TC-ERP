import { describe, expect, it } from 'vitest';
import {
  evaluateLabGateTechnologyScope,
  LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS,
} from './labGateTechnologyScope';

describe('labGateTechnologyScope SSOT', () => {
  it('ONT por UUID de catálogo', () => {
    expect(
      evaluateLabGateTechnologyScope({
        technologyId: LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS.ONT_GPON,
      }),
    ).toBe('IN_SCOPE');
  });

  it('IPTV por UUID → fuera de alcance', () => {
    expect(
      evaluateLabGateTechnologyScope({
        technologyId: '6b304962-e74c-4346-a767-3167f55812e1',
        technologyName: 'IPTV',
      }),
    ).toBe('NOT_APPLICABLE_TECHNOLOGY');
  });

  it('nombre EMTA 3.1 sin UUID → IN_SCOPE', () => {
    expect(evaluateLabGateTechnologyScope({ technologyName: 'EMTA 3.1' })).toBe('IN_SCOPE');
  });

  it('sin id ni nombre → revisión', () => {
    expect(evaluateLabGateTechnologyScope({})).toBe('REQUIRES_REVIEW');
  });
});