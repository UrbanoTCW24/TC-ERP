'use client';

import type React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

type Props = {
  totalCount?: number;
  page: number;
  totalPages?: number;
  startItem: number;
  endItem: number;
  pageSize: number;
  onPageChange?: React.Dispatch<React.SetStateAction<number>>;
  itemLabel?: string;
  /** Sin COUNT global (keyset): solo anterior / siguiente. */
  keysetMode?: boolean;
  hasMore?: boolean;
  onNextPage?: () => void;
  onPrevPage?: () => void;
};

export function TablePagination({
  totalCount,
  page,
  totalPages: totalPagesProp,
  startItem,
  endItem,
  pageSize,
  onPageChange,
  itemLabel = 'registros',
  keysetMode = false,
  hasMore = false,
  onNextPage,
  onPrevPage,
}: Props) {
  const totalPages = totalPagesProp ?? (keysetMode ? Math.max(page, hasMore ? page + 1 : page) : 1);
  const countForEmpty = totalCount ?? (endItem >= startItem && endItem > 0 ? endItem : 0);
  const isEmpty = countForEmpty === 0 && startItem === 0;

  const pageButtons = isEmpty
    ? []
    : Array.from({ length: totalPages }, (_, i) => i + 1)
    .filter((p) => p === 1 || p === totalPages || Math.abs(p - page) <= 2)
    .reduce<(number | 'gap')[]>((acc, p, idx, arr) => {
      if (idx > 0 && p - (arr[idx - 1] as number) > 1) acc.push('gap');
      acc.push(p);
      return acc;
    }, []);

  return (
    <div className="bg-slate-50/50 p-4 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-4 min-h-[72px]">
      {isEmpty ? (
        <span className="text-[10px] font-bold text-slate-500 uppercase tracking-widest w-full text-center">
          Sin registros
        </span>
      ) : (
        <>
      <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-6">
        <span className="text-[10px] font-bold text-slate-600 uppercase tracking-widest">
          Mostrando{' '}
          <span className="text-[#181c3a]">
            {startItem}-{endItem}
          </span>{' '}
          {!keysetMode && totalCount != null ? (
            <>
              de <span className="text-[#181c3a]">{totalCount}</span> {itemLabel}
            </>
          ) : (
            <>{itemLabel}</>
          )}
        </span>
        <span className="text-[9px] font-black text-slate-500 uppercase tracking-widest">
          {pageSize} por página · Hoja {page}
          {!keysetMode && totalPagesProp != null ? ` de ${totalPages}` : keysetMode && hasMore ? '+' : ''}
        </span>
      </div>
      <div className="flex items-center gap-1">
        {!keysetMode && (
        <button
          type="button"
          onClick={() => onPageChange?.(1)}
          disabled={page === 1}
          className="w-8 h-8 rounded-lg flex items-center justify-center text-[10px] font-black text-slate-600 hover:bg-[#181c3a] hover:text-white disabled:opacity-40 disabled:text-slate-500 disabled:cursor-not-allowed transition-all"
          title="Primera página"
        >
          «
        </button>
        )}
        <button
          type="button"
          onClick={() => (keysetMode ? onPrevPage?.() : onPageChange?.((p) => Math.max(1, p - 1)))}
          disabled={page === 1}
          className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-600 hover:bg-[#181c3a] hover:text-white disabled:opacity-40 disabled:text-slate-500 disabled:cursor-not-allowed transition-all"
          title="Página anterior"
        >
          <ChevronLeft size={14} />
        </button>
        {!keysetMode &&
        pageButtons.map((p, idx) =>
          p === 'gap' ? (
            <span
              key={`gap-${idx}`}
              className="w-8 h-8 flex items-center justify-center text-[10px] font-black text-slate-500"
            >
              …
            </span>
          ) : (
            <button
              key={p}
              type="button"
              onClick={() => onPageChange?.(p as number)}
              className={`w-8 h-8 rounded-lg flex items-center justify-center text-[10px] font-black transition-all ${
                page === p ? 'bg-[#181c3a] text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {p}
            </button>
          )
        )}
        <button
          type="button"
          onClick={() =>
            keysetMode ? onNextPage?.() : onPageChange?.((p) => Math.min(totalPages, p + 1))
          }
          disabled={keysetMode ? !hasMore : page === totalPages}
          className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-600 hover:bg-[#181c3a] hover:text-white disabled:opacity-40 disabled:text-slate-500 disabled:cursor-not-allowed transition-all"
          title="Siguiente página"
        >
          <ChevronRight size={14} />
        </button>
        {!keysetMode && (
        <button
          type="button"
          onClick={() => onPageChange?.(totalPages)}
          disabled={page === totalPages}
          className="w-8 h-8 rounded-lg flex items-center justify-center text-[10px] font-black text-slate-600 hover:bg-[#181c3a] hover:text-white disabled:opacity-40 disabled:text-slate-500 disabled:cursor-not-allowed transition-all"
          title="Última página"
        >
          »
        </button>
        )}
      </div>
        </>
      )}
    </div>
  );
}
