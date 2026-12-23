'use client';

import { useCallback, useRef, useState } from 'react';

/**
 * Exclusión síncrona para Guardar en Taller (antes del primer await).
 */
export function useWorkshopOperateSubmitLock() {
  const inFlightRef = useRef(false);
  const [submitting, setSubmitting] = useState(false);

  const tryAcquire = useCallback((): boolean => {
    if (inFlightRef.current) return false;
    inFlightRef.current = true;
    setSubmitting(true);
    return true;
  }, []);

  const release = useCallback(() => {
    inFlightRef.current = false;
    setSubmitting(false);
  }, []);

  return { submitting, tryAcquire, release, inFlightRef };
}