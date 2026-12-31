'use client';

/**
 * A LIST THE BROWSER ALREADY HOLDS, searched and paged (board ae9af453): the employees of a run made before fed8129b, which kept
 * no more than the ones it did not grant. It answers in the shape of `usePagedSearch`, so the search box and the "1 to 25 of 128" row are the shared
 * ones (components/paged-search.tsx).
 *
 * That run's answer names them all, so nothing more is asked of the server here. Every row can be reached: by its page, or by
 * the search. Another list, or another search, starts again on the first page.
 */
import { useMemo, useState } from 'react';
import type { PagedSearch } from '@/components/paged-search';

export function usePagedRows<Row>(
  /** Keep its identity while the list is the same one. Null until there is a list. */
  rows: readonly Row[] | null,
  size: number,
  /** A function declared outside the component, so its identity never changes. */
  matches: (row: Row, query: string) => boolean,
): { list: PagedSearch; shown: readonly Row[] } {
  const [search, setSearch] = useState('');
  const [at, setAt] = useState(0);
  const [held, setHeld] = useState(rows);
  if (held !== rows) {
    setHeld(rows);
    setAt(0);
  }
  const found = useMemo(() => (rows ?? []).filter((row) => matches(row, search)), [rows, search, matches]);
  const from = at * size;
  const shown = found.slice(from, from + size);
  return {
    shown,
    list: {
      search,
      setSearch: (value) => {
        setSearch(value);
        setAt(0);
      },
      searchNow: () => {},
      refresh: () => {},
      page: rows && { rows: shown, next: null, total: { count: found.length, capped: false } },
      busy: false,
      error: null,
      from: from + 1,
      previous: at > 0 ? () => void setAt(at - 1) : null,
      next: from + size < found.length ? () => void setAt(at + 1) : null,
    },
  };
}
