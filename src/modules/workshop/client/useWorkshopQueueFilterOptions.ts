'use client';

import { useQuery } from '@tanstack/react-query';
import type { WorkshopTabId } from '@/modules/workshop/client/workshop';
import { fetchWorkshopQueueFilterOptionsViaApi } from '@/lib/api/workshopTasks';
import type { WorkshopQueueListParams } from '@/modules/workshop/client/workshopQueueQueryParams';
import { serializeWorkshopExcelFilters } from '@/modules/workshop/shared/workshopQueueFilterCodec';
import type { WorkshopQueueFilterCol } from '@/modules/workshop/shared/workshopQueueColumnFilters';

export function workshopQueueFilterOptionsQueryKey(
  tab: WorkshopTabId,
  listParams: WorkshopQueueListParams,
) {
  const excel = listParams.excelFilters
    ? serializeWorkshopExcelFilters(listParams.excelFilters)
    : null;
  return [
    'workshop-queue-filter-options',
    tab,
    listParams.technologyId ?? '',
    listParams.modelId ?? '',
    excel ? JSON.stringify(excel) : '',
  ] as const;
}

export function useWorkshopQueueFilterOptions(
  tab: WorkshopTabId,
  enabled: boolean,
  listParams: WorkshopQueueListParams,
) {
  return useQuery({
    queryKey: workshopQueueFilterOptionsQueryKey(tab, listParams),
    queryFn: () => fetchWorkshopQueueFilterOptionsViaApi(tab, listParams),
    enabled,
    staleTime: 90_000,
    refetchOnWindowFocus: false,
  });
}

export function emptyWorkshopFilterOptions(): Record<WorkshopQueueFilterCol, string[]> {
  return {} as Record<WorkshopQueueFilterCol, string[]>;
}