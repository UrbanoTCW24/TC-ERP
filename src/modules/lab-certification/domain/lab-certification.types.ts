export type LabGate = 'INITIAL_DIAGNOSTIC' | 'QUALITY_CONTROL' | 'DISPATCH';

export type LabRunState =
  | 'PASS'
  | 'FAIL'
  | 'MISSING'
  | 'INCOMPLETE'
  | 'ABORTED'
  | 'NOT_RUN'
  /** Corrida de un ciclo anterior — expuesta al cliente como certificación vencida. */
  | 'EXPIRED'
  /** Estado interno previo al mapeo a EXPIRED (no usar en contratos UI/API). */
  | 'STALE'
  | 'INVALID'
  /** Ciclo iniciado antes de `lab_gate_effective_from`; certificación obligatoria no aplica (no es PASS). */
  | 'NOT_APPLICABLE_LEGACY_CYCLE'
  /** Tecnología fuera de alcance (IPTV, STB, DTH, etc.). */
  | 'NOT_APPLICABLE_TECHNOLOGY'
  /** Datos insuficientes o inconsistentes (tecnología o ingreso); no equivale a PASS. */
  | 'REQUIRES_REVIEW';

export type LabVigencyStatus = 'OK' | 'STALE' | 'UNKNOWN';

export interface LabValidationResult {
  allowed: boolean;
  gate: LabGate;
  state: LabRunState;
  seriesId: string;
  serial: string;
  serviceOrderId?: string;
  serviceOrderLabel?: string;
  ingressCount?: number;
  runId?: string;
  recordedAt?: string;
  completedAt?: string;
  profile?: string;
  station?: string;
  deviceType?: string;
  cycleStartAt?: string;
  vigencyStatus: LabVigencyStatus;
  reasonCode?: string;
  message?: string;
  /** Resultado técnico del laboratorio (PASS/FAIL) cuando aplica. */
  labVerdict?: string;
  /** Cumpliría la política de Gate 01 (informativo en Fase 1). */
  policyCompliant: boolean;
  /** En Fase 1 no bloquea transacciones; refleja política futura. */
  transactionalBlock: boolean;
  /** Obligatoriedad de certificación para este ciclo (false = ciclo legado). */
  gateMandatory?: boolean;
  /** Fecha de corte configurada (calendario GT). */
  labGateEffectiveFrom?: string;
  /** Catálogo `technologies.id` del equipo. */
  technologyId?: string;
  technologyName?: string;
  labGatePolicyVersion?: number;
  labGateEnforcementMode?: 'informational' | 'mandatory';
  transactionalEnforcementActive?: boolean;
  configurationLoadedFrom?: 'database' | 'default' | 'unavailable';
}

export interface EquipmentSerialContext {
  seriesId: string;
  serviceOrderId: string | null;
  ingressCount: number;
  aliases: string[];
  primarySerial: string;
  serviceOrderLabel?: string;
  technologyId?: string | null;
  technologyName?: string | null;
}

export interface IngressCycleContext {
  cycleStartAt: string | null;
  confidence: 'high' | 'low';
  source?: string;
}