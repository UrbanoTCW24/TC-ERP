'use client';

import { useQuery } from '@tanstack/react-query';
import { fetchReferenceCatalogsViaApi } from '@/lib/api/referenceCatalogs';

export function usePalletCatalogs() {
  return useQuery({
    queryKey: ['pallet-catalogs'],
    queryFn: fetchReferenceCatalogsViaApi,
    staleTime: 300_000,
  });
}