export type LabGateBlockedFailure = {
  seriesId: string;
  reasonCode: string;
  message: string;
  serial?: string;
};

export class LabGateBlockedException extends Error {
  readonly failures: LabGateBlockedFailure[];

  constructor(failures: LabGateBlockedFailure[]) {
    const primary = failures[0];
    super(
      primary?.message ??
        'La transición está bloqueada por la política de certificación de laboratorio.',
    );
    this.name = 'LabGateBlockedException';
    this.failures = failures;
  }
}