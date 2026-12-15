'use client';

import { useEffect, useMemo, useState } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import {
  DESPACHO_HISTORY_ALLOWED_PAGE_SIZES,
  DESPACHO_HISTORY_DEFAULT_PAGE_SIZE,
} from '@/app/api/v1/despacho/history/despachoHistoryMapper';
import { fetchDespachoHistoryPage } from '@/lib/api/despachoReads';

export type DespachoHistoryPageSize = (typeof DESPACHO_HISTORY_ALLOWED_PAGE_SIZES)[number];

const SEARCH_DEBOUNCE_MS = 400;

export function useDespachoHistoryQuery(enabled: boolean) {
  const [pageSize, setPageSize] = useState<DespachoHistoryPageSize>(DESPACHO_HISTORY_DEFAULT_PAGE_SIZE);
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [pageIndex, setPageIndex] = useState(0);
  const [cursorStack, setCursorStack] = useState<(string | null)[]>([null]);
  useEffect(() => {
    const handle = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(handle);
  }, [searchInput]);

  useEffect(() => {
    setPageIndex(0);
    setCursorStack([null]);
  }, [debouncedSearch, pageSize]);

  const currentCursor = cursorStack[pageIndex] ?? null;

  const query = useQuery({
    queryKey: ['despacho-history', pageSize, debouncedSearch, pageIndex, currentCursor],
    queryFn: ({ signal }) =>
      fetchDespachoHistoryPage({
        pageSize,
        cursor: currentCursor,
        q: debouncedSearch || undefined,
        signal,
      }),
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });

  const items = query.data?.items ?? [];
  const hasMore = Boolean(query.data?.hasMore);
  const nextCursor = query.data?.nextCursor ?? null;

  const startItem = items.length === 0 ? 0 : pageIndex * pageSize + 1;
  const endItem = pageIndex * pageSize + items.length;

  const canGoPrev = pageIndex > 0;
  const canGoNext = hasMore && Boolean(nextCursor);

  const goNextPage = () => {
    if (!canGoNext || !nextCursor) return;
    setCursorStack((prev) => {
      const next = [...prev];
      if (next.length <= pageIndex + 1) next.push(nextCursor);
      else next[pageIndex + 1] = nextCursor;
      return next;
    });
    setPageIndex((p) => p + 1);
  };

  const goPrevPage = () => {
    if (!canGoPrev) return;
    setPageIndex((p) => Math.max(0, p - 1));
  };

  const flushSearchNow = useMemo(
    () => (value: string) => {
      setSearchInput(value);
      setDebouncedSearch(value.trim());
    },
    [],
  );

  return {
    query,
    items,
    pageSize,
    setPageSize,
    pageNumber: pageIndex + 1,
    hasMore,
    canGoPrev,
    canGoNext,
    goNextPage,
    goPrevPage,
    searchInput,
    setSearchInput,
    flushSearchNow,
    startItem,
    endItem,
    isSearchPending: searchInput.trim() !== debouncedSearch,
  };
}