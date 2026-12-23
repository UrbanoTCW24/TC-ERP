/**
 * SSOT — tecnologías sujetas al Gate de Certificación de Laboratorio.
 * IDs alineados a tabla `technologies` de TC-ERP (catálogo de referencia).
 */
export const LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS = {
  /** ONT / GPON */
  ONT_GPON: '301ed19a-1bf6-4745-bdfe-fe8b97b625b2',
  /** EMTA DOCSIS 3.0 */
  EMTA_DOCSIS_3_0: 'cdb3b1eb-3cac-43f8-aadb-288f24d02fd7',
  /** EMTA DOCSIS 3.1 */
  EMTA_DOCSIS_3_1: '5a9cf06e-182e-4d77-9b34-c58c8a5f4e2f',
} as const;

export type LabGateCertificationTechnologyKey = keyof typeof LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS;

const ELIGIBLE_ID_SET = new Set<string>(Object.values(LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS));

/** Nombres canónicos del catálogo `technologies.name` (respaldo cuando falta UUID). */
export const LAB_GATE_ELIGIBLE_TECHNOLOGY_NAMES = ['ONT', 'EMTA 3.0', 'EMTA 3.1'] as const;

const ELIGIBLE_NAME_SET = new Set(
  LAB_GATE_ELIGIBLE_TECHNOLOGY_NAMES.map((n) => normalizeTechnologyCatalogName(n)),
);

export function normalizeTechnologyCatalogName(name: string): string {
  return name.trim().toUpperCase().replace(/\s+/g, ' ');
}

export type LabGateTechnologyVerdict =
  | 'IN_SCOPE'
  | 'NOT_APPLICABLE_TECHNOLOGY'
  | 'REQUIRES_REVIEW';

/**
 * Alcance por tecnología de catálogo (`technologies.id` / `name`).
 * No usar nombre comercial del modelo como autoridad.
 */
export function evaluateLabGateTechnologyScope(input: {
  technologyId?: string | null;
  technologyName?: string | null;
}): LabGateTechnologyVerdict {
  const id = input.technologyId?.trim();
  if (id) {
    if (ELIGIBLE_ID_SET.has(id)) return 'IN_SCOPE';
    return 'NOT_APPLICABLE_TECHNOLOGY';
  }

  const name = input.technologyName ? normalizeTechnologyCatalogName(input.technologyName) : '';
  if (!name) return 'REQUIRES_REVIEW';
  if (ELIGIBLE_NAME_SET.has(name)) return 'IN_SCOPE';
  return 'NOT_APPLICABLE_TECHNOLOGY';
}

export function isLabGateCertificationTechnologyId(technologyId: string): boolean {
  return ELIGIBLE_ID_SET.has(technologyId.trim());
}