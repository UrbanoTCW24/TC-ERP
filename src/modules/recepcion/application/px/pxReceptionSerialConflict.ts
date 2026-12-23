import type { PxScannedSeries } from '@/app/(erp)/recepcion/types/reception.types';
import { prepareScannedSerial } from '@/shared/validation/serialDigitRules';

export type PxSerialSlot = 'S1' | 'S2' | 'S3' | 'S4';

export type PxReceptionSerialConflict = {
  serial: string;
  formSlot: PxSerialSlot;
  existingBoxCode: string;
  existingSlot: PxSerialSlot;
  existingEquipmentId?: string;
};

const FORM_SLOT_ORDER: PxSerialSlot[] = ['S1', 'S2', 'S3', 'S4'];

function normalizedSlotValue(raw: string | undefined): string {
  return prepareScannedSerial(String(raw ?? ''));
}

/** Slots normalizados ya capturados en un equipo de la grilla. */
export function pxEquipmentSerialSlots(
  equipment: PxScannedSeries,
): Array<{ slot: PxSerialSlot; value: string }> {
  const rows: Array<{ slot: PxSerialSlot; value: string }> = [];
  const sn = normalizedSlotValue(equipment.sn);
  if (sn) rows.push({ slot: 'S1', value: sn });
  const s2 = normalizedSlotValue(equipment.s2);
  if (s2) rows.push({ slot: 'S2', value: s2 });
  const s3 = normalizedSlotValue(equipment.s3);
  if (s3) rows.push({ slot: 'S3', value: s3 });
  const s4 = normalizedSlotValue(equipment.s4);
  if (s4) rows.push({ slot: 'S4', value: s4 });
  return rows;
}

/**
 * Primera colisión entre lo que se está pistoleando y equipos ya en la recepción (memoria).
 * Usa la misma normalización que el envío al servidor (`prepareScannedSerial`).
 */
export function findPxReceptionSerialConflict(
  currentScans: string[],
  liveSeries: PxScannedSeries[],
): PxReceptionSerialConflict | null {
  const formEntries: Array<{ slot: PxSerialSlot; value: string }> = [];
  for (let i = 0; i < Math.min(currentScans.length, FORM_SLOT_ORDER.length); i += 1) {
    const value = normalizedSlotValue(currentScans[i]);
    if (value) {
      formEntries.push({ slot: FORM_SLOT_ORDER[i]!, value });
    }
  }

  if (formEntries.length === 0) return null;

  const firstHitBySerial = new Map<
    string,
    { boxCode: string; slot: PxSerialSlot; equipmentId?: string }
  >();

  for (const equipment of liveSeries) {
    const boxCode = String(equipment.boxCode || '').trim();
    if (!boxCode) continue;
    for (const { slot, value } of pxEquipmentSerialSlots(equipment)) {
      if (!firstHitBySerial.has(value)) {
        firstHitBySerial.set(value, {
          boxCode,
          slot,
          equipmentId: equipment.equipmentId,
        });
      }
    }
  }

  for (const { slot: formSlot, value } of formEntries) {
    const existing = firstHitBySerial.get(value);
    if (existing) {
      return {
        serial: value,
        formSlot,
        existingBoxCode: existing.boxCode,
        existingSlot: existing.slot,
        existingEquipmentId: existing.equipmentId,
      };
    }
  }

  return null;
}

export function formatPxPreflightDuplicateDescription(conflict: PxReceptionSerialConflict): string {
  let body = `La serie ${conflict.serial}, ingresada en ${conflict.formSlot}, ya está registrada`;
  if (conflict.existingBoxCode) {
    body += ` en la caja ${conflict.existingBoxCode}`;
  }
  if (conflict.existingSlot) {
    body += `, posición ${conflict.existingSlot}`;
  }
  return `${body}. Revise esa caja antes de continuar.`;
}