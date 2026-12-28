export type EquipmentUnitPayload = {
  main_serial: string;
  model_id: string;
  brand_id: string;
  all_series: string[];
  material?: string;
};

export type ClassifyBatchParams = {
  receptionId: string;
  sapTransferId: string;
  units: EquipmentUnitPayload[];
  registeredBy: string;
  /** Trazabilidad end-to-end del lote (Fase 2.5). */
  correlationId?: string;
};

export type BlockReturnFormData = {
  motivo: string;
  guiaSalida: string;
  observaciones?: string;
};

export type ClassifySerialSlot = 'S1' | 'S2' | 'S3' | 'S4';

export type ClassifyUnitSkipError = {
  main_serial?: string;
  serial?: string;
  /** Posición exacta cuando el RPC la informa (S1–S4). */
  serial_slot?: ClassifySerialSlot;
  error?: string;
  code?: string;
  active_os?: string;
  active_status?: string;
  error_category?: string;
  is_technical_error?: boolean;
  constraint_name?: string;
  correlation_id?: string;
};

export type ClassifyErrorDiagnostic = {
  code?: string;
  conflictingSerial?: string;
  mainSerial?: string;
  /** Solo S1–S4 si el payload lo permite; sin adivinar S2 vs S3 vs S4. */
  serialSlot?: ClassifySerialSlot;
  /** true cuando serial ≠ main_serial y no hay serial_slot exacto */
  isSecondarySerialConflict?: boolean;
  activeOsLabel?: string;
  activeStatus?: string;
  rawError?: string;
  correlationId?: string;
  errorCategory?: string;
  isTechnicalError?: boolean;
};

/** Resultado agregado para HTTP / UI CAC (éxito vs parcial vs timeout infra). */
export type ClassifyBatchOutcome =
  | 'success'
  | 'partial_success'
  | 'infrastructure_timeout'
  | 'rejected_all'
  | 'error';

export type ClassifyBatchResult = {
  data?: unknown[];
  /** Clasificación estable del resultado del lote (independiente del status HTTP). */
  outcome?: ClassifyBatchOutcome;
  /** true cuando 57014/timeout upstream sin cierre reconciliado del lote completo. */
  infrastructureTimeout?: boolean;
  error?: string;
  /** Título humanizado alineado con `error` (toast Backoffice). */
  errorTitle?: string;
  /** Código PostgREST/Postgres del último RPC (diagnóstico interno). */
  rpcCode?: string;
  /** Unidades omitidas por el RPC (p. ej. serie duplicada / OS activa). */
  skippedErrors?: ClassifyUnitSkipError[];
  /** Primer skip del RPC con código, serie, OS y correlación preservados. */
  diagnostic?: ClassifyErrorDiagnostic;
  unitsProcessed?: number;
  unitsSkipped?: number;
  /** true cuando el RPC rechazó todas las unidades del lote (preflight o rejected_all). */
  rejectedAll?: boolean;
  /** true cuando el fallo corresponde a un error técnico (numeración/concurrencia/integridad), no atribuible al CAC. */
  isTechnicalError?: boolean;
};

export type BlockReturnResult = {
  success?: boolean;
  unitsCount?: number;
  sapBase?: string;
  documentsCount?: number;
  documents?: string[];
  error?: string;
};
