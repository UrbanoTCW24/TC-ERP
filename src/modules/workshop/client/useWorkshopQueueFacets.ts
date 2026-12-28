'use client';

import { useQuery } from '@tanstack/react-query';
import type { WorkshopTabId } from '@/modules/workshop/client/workshop';
import { apiFetch } from '@/lib/http/apiFetch';

export type WorkshopQueueFacets = {
  technologies: Array<{ id: string; name: string; os_count: number }>;
  models: Array<{ id: string; name: string; technology_id: string | null; os_count: number }>;
};

async function fetchWorkshopQueueFacets(tab: WorkshopTabId): Promise<WorkshopQueueFacets> {
  const res = await apiFetch(`/api/v1/workshop/queue-facets?tab=${tab}`, { credentials: 'include' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error ?? `HTTP ${res.status}`);
  }
  return data as WorkshopQueueFacets;
}

export function workshopQueueFacetsQueryKey(tab: WorkshopTabId) {
  return ['workshop-queue-facets', tab] as const;
}

export function useWorkshopQueueFacets(tab: WorkshopTabId, enabled: boolean) {
  return useQuery({
    queryKey: workshopQueueFacetsQueryKey(tab),
    queryFn: () => fetchWorkshopQueueFacets(tab),
    enabled,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
}