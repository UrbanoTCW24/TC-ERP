'use client';

import { Printer } from 'lucide-react';
import { Button } from '@/components/ui';
import {
  CLARO_TSC_LABEL_OPTIONS,
  type ClaroTscLabelKind,
} from '../claroTscLabelCatalog';

type ClaroTscPrintControlsProps = {
  labelKind: ClaroTscLabelKind;
  onLabelKindChange: (kind: ClaroTscLabelKind) => void;
  manualLote: string;
  onManualLoteChange: (value: string) => void;
  printCount: number;
  canPrint: boolean;
  blockReason: string | null;
  onPrint: () => void;
  selectionCount: number;
};

export function ClaroTscPrintControls({
  labelKind,
  onLabelKindChange,
  manualLote,
  onManualLoteChange,
  printCount,
  canPrint,
  blockReason,
  onPrint,
  selectionCount,
}: ClaroTscPrintControlsProps) {
  const selectedOption = CLARO_TSC_LABEL_OPTIONS.find((o) => o.id === labelKind);

  return (
    <div className="flex w-full flex-col gap-2 xl:w-auto xl:min-w-[320px]">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:flex-wrap">
        <label className="flex flex-col gap-1 min-w-[180px]">
          <span className="text-[9px] font-black uppercase tracking-wide text-purple-800">
            Etiqueta TSC
          </span>
          <select
            value={labelKind}
            onChange={(e) => onLabelKindChange(e.target.value as ClaroTscLabelKind)}
            className="rounded-xl border border-purple-200 bg-white px-3 py-2 text-xs font-bold text-slate-800 shadow-sm outline-none focus:border-purple-500"
          >
            {CLARO_TSC_LABEL_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>

        {labelKind === 'lote_manual' ? (
          <label className="flex flex-1 flex-col gap-1 min-w-[160px]">
            <span className="text-[9px] font-black uppercase tracking-wide text-purple-800">
              Código de lote
            </span>
            <input
              type="text"
              value={manualLote}
              onChange={(e) => onManualLoteChange(e.target.value)}
              placeholder="Ej. RP20170601"
              className="rounded-xl border border-purple-200 bg-white px-3 py-2 text-xs font-black uppercase tracking-wide text-slate-900 shadow-sm outline-none focus:border-purple-500"
              autoComplete="off"
            />
          </label>
        ) : null}

        <Button
          variant="outline"
          className={
            canPrint
              ? 'border-purple-300 bg-purple-50 text-purple-900 font-black hover:bg-purple-100'
              : 'border-purple-200 bg-purple-50/60 text-purple-400 font-black cursor-not-allowed opacity-90'
          }
          disabled={!canPrint}
          leftIcon={<Printer className="w-4 h-4" />}
          title={
            canPrint
              ? `Imprimir ${printCount} etiqueta${printCount === 1 ? '' : 's'} TSC`
              : blockReason || 'Complete los datos para imprimir'
          }
          onClick={() => onPrint()}
        >
          Imprimir
          {printCount > 0 ? ` (${printCount})` : ''}
        </Button>
      </div>

      {selectedOption ? (
        <p className="text-[10px] font-semibold leading-snug text-slate-600">
          {selectedOption.hint}
          {selectionCount > 0 ? (
            <span className="text-purple-800">
              {' '}
              · {selectionCount} equipo{selectionCount === 1 ? '' : 's'} en la selección
            </span>
          ) : null}
        </p>
      ) : null}

      {!canPrint && blockReason ? (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[10px] font-bold text-amber-900">
          {blockReason}
        </p>
      ) : null}
    </div>
  );
}