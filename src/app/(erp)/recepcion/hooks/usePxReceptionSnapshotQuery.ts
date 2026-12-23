'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import {
  pxReceptionQueryKey,
  PX_RECEPTION_QUERY_SCOPE,
} from '@/modules/recepcion/client/pxReceptionSnapshotQuery';
import type { PxSnapshotCacheEntry } from '@/modules/recepcion/client/pxReceptionSession.types';

/**
 * Server state SSOT — lectura del snapshot desde TanStack Query cache.
 * Fetch solo vía comandos explícitos de sesión (setQueryData tras resume/start).
 * useSyncExternalStore suscribe cambios de caché (setQueryData no dispara queryFn solo).
 */
export function usePxReceptionSnapshotQuery(receptionId: string | null) {
  const queryClient = useQueryClient();

  const data = useSyncExternalStore(
    (onStoreChange) => {
      if (!receptionId) return () => undefined;
      return queryClient.getQueryCache().subscribe((event) => {
        const key = event?.query?.queryKey;
        if (!key || key[0] !== PX_RECEPTION_QUERY_SCOPE || key[1] !== receptionId) return;
        onStoreChange();
      });
    },
    () => {
      if (!receptionId) return null;
      return queryClient.getQueryData<PxSnapshotCacheEntry>(pxReceptionQueryKey(receptionId)) ?? null;
    },
    () => null,
  );

  return {
    data,
    isLoading: false,
    isFetching: false,
    isError: false,
    error: null,
    status: data ? ('success' as const) : ('pending' as const),
    fetchStatus: 'idle' as const,
  };
}