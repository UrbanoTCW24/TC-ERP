'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { erpFieldClass, erpLabelClass } from '@/lib/design/tokens';
import { QrCode } from 'lucide-react';
import { palletErrorMessage, scanPalletApi } from '@/lib/api/dispatchPallets';

type Props = {
  palletId: string;
  disabled?: boolean;
  onScanned: () => void;
};

export function PalletScanField({ palletId, disabled, onScanned }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const busyRef = useRef(false);
  const [token, setToken] = useState('');
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string; latencyMs?: number } | null>(null);

  const focusInput = useCallback(() => {
    requestAnimationFrame(() => inputRef.current?.focus());
  }, []);

  useEffect(() => {
    focusInput();
  }, [focusInput, palletId]);

  async function submit(raw: string) {
    const value = raw.trim();
    if (!value || busyRef.current || disabled) return;
    busyRef.current = true;
    setFeedback(null);
    try {
      const idempotencyKey = crypto.randomUUID();
      const result = await scanPalletApi(palletId, value, idempotencyKey);
      setFeedback({
        ok: true,
        text: `Equipo registrado (${result.item_count ?? '—'} en tarima)`,
        latencyMs: result.latencyMs,
      });
      setToken('');
      onScanned();
      focusInput();
    } catch (e) {
      const err = e as Error & { code?: string; latencyMs?: number };
      setFeedback({
        ok: false,
        text: palletErrorMessage(err.code, err.message),
        latencyMs: err.latencyMs,
      });
      focusInput();
    } finally {
      busyRef.current = false;
    }
  }

  return (
    <div className="space-y-2">
      <label className="flex flex-col gap-1">
        <span className={`${erpLabelClass} flex items-center gap-2`}>
          <QrCode className="w-4 h-4" /> Pistoleo (serie / S2 / S3 / S4)
        </span>
        <input
          ref={inputRef}
          className={erpFieldClass}
          value={token}
          disabled={disabled || busyRef.current}
          autoComplete="off"
          data-testid="pallet-scan-input"
          onChange={(e) => setToken(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void submit(token);
            }
          }}
          placeholder="Escanee y pulse Enter"
        />
      </label>
      {feedback ? (
        <div
          role="status"
          data-testid="pallet-scan-feedback"
          className={`text-sm px-3 py-2 rounded-lg border ${
            feedback.ok
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          {feedback.text}
          {feedback.latencyMs != null ? (
            <span className="ml-2 text-xs opacity-70">{feedback.latencyMs} ms</span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}