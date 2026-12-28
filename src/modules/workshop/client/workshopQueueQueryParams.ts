import {
  hasActiveWorkshopQueueExcelFilters,
  type WorkshopQueueExcelFilters,
  type WorkshopQueueFilterCol,
} from '@/modules/workshop/shared/workshopQueueColumnFilters';
import { serializeWorkshopExcelFilters } from '@/modules/workshop/shared/workshopQueueFilterCodec';

export type WorkshopQueueListParams = {
  technologyId?: string | null;
  modelId?: string | null;
  sortCol?: WorkshopQueueFilterCol | null;
  sortDir?: 'asc' | 'desc' | null;
  excelFilters?: WorkshopQueueExcelFilters;
  search?: string;
};

export function workshopQueueUsesServerPageIndex(params: WorkshopQueueListParams): boolean {
  return Boolean(
    params.technologyId ||
      params.modelId ||
      params.sortCol ||
      (params.excelFilters && hasActiveWorkshopQueueExcelFilters(params.excelFilters)) ||
      params.search?.trim(),
  );
}

export function buildWorkshopTasksSearchParams(
  tab: string,
  request: WorkshopQueueListParams & {
    page?: number;
    cursor?: string | null;
    limit?: number;
  },
): URLSearchParams {
  const params = new URLSearchParams({ tab });
  if (request.limit) params.set('limit', String(request.limit));
  if (request.page != null) params.set('page', String(request.page));
  if (request.cursor) params.set('cursor', request.cursor);
  if (request.search?.trim()) {
    params.set('q', request.search.trim());
  }
  if (request.technologyId) params.set('technology_id', request.technologyId);
  if (request.modelId) params.set('model_id', request.modelId);
  if (request.sortCol) params.set('sort_col', request.sortCol);
  if (request.sortDir) params.set('sort_dir', request.sortDir);
  const wire = request.excelFilters
    ? serializeWorkshopExcelFilters(request.excelFilters)
    : null;
  if (wire) params.set('excel_filters', JSON.stringify(wire));
  return params;
}