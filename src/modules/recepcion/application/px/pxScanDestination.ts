export type PxScanFormDestination = {
  receptionId: string;
  boxCode: string;
  boxId: string;
};

export const PX_SCAN_FORM_ATTR = {
  receptionId: 'data-px-reception-id',
  boxCode: 'data-px-box-code',
  boxId: 'data-px-box-id',
} as const;

export function readPxScanDestinationFromForm(form: HTMLFormElement | null): PxScanFormDestination | null {
  if (!form) return null;
  const receptionId = form.getAttribute(PX_SCAN_FORM_ATTR.receptionId)?.trim() ?? '';
  const boxCode = form.getAttribute(PX_SCAN_FORM_ATTR.boxCode)?.trim() ?? '';
  const boxId = form.getAttribute(PX_SCAN_FORM_ATTR.boxId)?.trim() ?? '';
  if (!receptionId || !boxCode || !boxId) return null;
  return { receptionId, boxCode, boxId };
}

export type PxScanDestinationSnapshot = {
  receptionId: string | null;
  boxCode: string | null;
  boxId: string | null;
};

export function destinationsMatch(
  requested: Pick<PxScanFormDestination, 'receptionId' | 'boxCode' | 'boxId'>,
  active: PxScanDestinationSnapshot,
): boolean {
  return (
    Boolean(active.receptionId) &&
    Boolean(active.boxCode) &&
    Boolean(active.boxId) &&
    requested.receptionId === active.receptionId &&
    requested.boxCode === active.boxCode &&
    requested.boxId === active.boxId
  );
}