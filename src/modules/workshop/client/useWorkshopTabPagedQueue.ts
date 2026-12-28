'use client';

import { useEffect, useRef } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { WorkshopTabId } from '@/modules/workshop/client/workshop';
import { fetchWorkshopTasksPageViaApi } from '@/lib/api/workshopTasks';
import { WORKSHOP_QUEUE_PAGE_SIZE } from '@/modules/workshop/shared/workshopQueueTablePolicy';
import type { WorkshopQueueListParams } from '@/modules/workshop/client/workshopQueueQueryParams';
import { workshopQueueUsesServerPageIndex } from '@/modules/workshop/client/workshopQueueQueryParams';
import { serializeWorkshopExcelFilters } from '@/modules/workshop/shared/workshopQueueFilterCodec';

export function workshopTabPagedQueryKey(
  tab: WorkshopTabId,
  page: number,
  listParams?: WorkshopQueueListParams,
) {
  const excel = listParams?.excelFilters
    ? serializeWorkshopExcelFilters(listParams.excelFilters)
    : null;
  return [
    'workshop-tab-paged',
    tab,
    page,
    listParams?.technologyId ?? '',
    listParams?.modelId ?? '',
    listParams?.sortCol ?? '',
    listParams?.sortDir ?? '',
    listParams?.search ?? '',
    excel ? JSON.stringify(excel) : '',
  ] as const;
}

/**
 * Paginación server-side por cursor (colas Taller sin filtros Excel/tech en cliente).
 * Cachea cursores por hoja para navegar sin recargar miles de OS.
 */
export function useWorkshopTabPagedQueue(
  tab: WorkshopTabId,
  page: number,
  enabled: boolean,
  listParams: WorkshopQueueListParams = {},
) {
  const cursorAfterPageRef = useRef<Map<number, string | null>>(new Map([[1, null]]));
  const serverPageIndex = workshopQueueUsesServerPageIndex(listParams);

  useEffect(() => {
    cursorAfterPageRef.current = new Map([[1, null]]);
  }, [tab, serverPageIndex, listParams.technologyId, listParams.modelId]);

  return useQuery({
    queryKey: workshopTabPagedQueryKey(tab, page, listParams),
    queryFn: async () => {
      if (serverPageIndex) {
        return fetchWorkshopTasksPageViaApi(
          tab,
          null,
          listParams.search,
          WORKSHOP_QUEUE_PAGE_SIZE,
          { ...listParams, page },
        );
      }

      let cursor: string | null = null;

      for (let p = 1; p < page; p++) {
        const cachedNext = cursorAfterPageRef.current.get(p + 1);
        if (cachedNext !== undefined) {
          cursor = cachedNext;
          if (cursor == null) break;
          continue;
        }

        const step = await fetchWorkshopTasksPageViaApi(
          tab,
          cursor,
          undefined,
          WORKSHOP_QUEUE_PAGE_SIZE,
        );
        cursorAfterPageRef.current.set(p + 1, step.nextCursor);
        cursor = step.nextCursor;
        if (!cursor) break;
      }

      const result = await fetchWorkshopTasksPageViaApi(
        tab,
        cursor,
        undefined,
        WORKSHOP_QUEUE_PAGE_SIZE,
      );
      cursorAfterPageRef.current.set(page + 1, result.nextCursor);
      return result;
    },
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
}
