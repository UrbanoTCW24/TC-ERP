import type { QueryClient } from '@tanstack/react-query';

const DEBOUNCE_MS = 450;
let scheduled: ReturnType<typeof setTimeout> | null = null;
let pendingClient: QueryClient | null = null;

/** Agrupa invalidaciones de conteos tras operaciones confirmadas. */
export function scheduleWorkshopTabCountsRefresh(queryClient: QueryClient) {
  pendingClient = queryClient;
  if (scheduled) clearTimeout(scheduled);
  scheduled = setTimeout(() => {
    if (pendingClient) {
      void pendingClient.invalidateQueries({ queryKey: ['workshop-tab-counts'] });
    }
    scheduled = null;
    pendingClient = null;
  }, DEBOUNCE_MS);
}

export function flushWorkshopTabCountsRefresh(queryClient: QueryClient) {
  if (scheduled) {
    clearTimeout(scheduled);
    scheduled = null;
  }
  pendingClient = null;
  return queryClient.invalidateQueries({ queryKey: ['workshop-tab-counts'] });
}