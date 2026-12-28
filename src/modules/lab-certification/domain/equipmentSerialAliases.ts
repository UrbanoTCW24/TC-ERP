import { normalizeSerial } from '@/lib/sap/normalizeSerial';
import type { EquipmentSerialContext } from './lab-certification.types';

export type SeriesRowForLab = {
  id: string;
  serial_number?: string | null;
  s2?: string | null;
  s3?: string | null;
  s4?: string | null;
  service_order_id?: string | null;
  ingress_count?: number | null;
  created_at?: string | null;
  service_orders?: { os_label?: string | null } | null;
  model_id?: string | null;
  models?:
    | {
        technology_id?: string | null;
        technologies?: { id?: string; name?: string | null } | null;
      }
    | null;
};

export function buildSerialAliasesFromSeriesRow(row: SeriesRowForLab): string[] {
  const out = new Set<string>();
  for (const raw of [row.serial_number, row.s2, row.s3, row.s4]) {
    const n = normalizeSerial(raw);
    if (n) out.add(n);
  }
  return [...out];
}

export function toEquipmentSerialContext(row: SeriesRowForLab): EquipmentSerialContext {
  const aliases = buildSerialAliasesFromSeriesRow(row);
  const primarySerial = aliases[0] ?? '';
  const technologyId =
    row.models?.technologies?.id ?? row.models?.technology_id ?? null;
  const technologyName = row.models?.technologies?.name
    ? String(row.models.technologies.name)
    : null;

  return {
    seriesId: String(row.id),
    serviceOrderId: row.service_order_id ? String(row.service_order_id) : null,
    ingressCount: Math.max(1, Number(row.ingress_count) || 1),
    aliases,
    primarySerial,
    serviceOrderLabel: row.service_orders?.os_label
      ? String(row.service_orders.os_label)
      : undefined,
    technologyId: technologyId ? String(technologyId) : null,
    technologyName,
  };
}