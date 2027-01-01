'use client';

/**
 * A LIST THE SERVER SEARCHES AND PAGES, inside a drawer or a step: the state (`usePagedSearch`), the search box and the
 * "1 to 20 of 186, Previous, Next" row. Boards 864b2f2d and ae9af453.
 *
 * NEVER EVERY ROW IN THE BROWSER. One page is held. Next sends back the key the server gave with the page (a keyset, never a
 * row number); Previous returns to a key already used.
 *
 * NOT A FIELD OF THE FORM AROUND IT. Typing here never reaches the form's change listener, and Enter never submits it.
 *
 * THE PAGE A PERSON IS READING STAYS while the next is fetched, and an answer that arrives after a newer question is
 * dropped. For a list whose address holds its page, use components/pager.tsx.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button, inputCls, pagerStepButtonCls } from '@/components/ui';
import { cn } from '@/lib/utils';
import type { ListTotal } from '@/lib/pagination';

/** One page as a server action answers it. `next` asks for the page after it; null on the last. */
export type SearchPage<Row, Key> = { rows: Row[]; next: Key | null; total: ListTotal };
export type SearchAnswer<T> = { ok: true; value: T } | { ok: false; error: string };

const SEARCH_WAIT_MS = 250;

type Place<Key> = { key: Key | null; from: number };

export function usePagedSearch<Row, Key, Page extends SearchPage<Row, Key> = SearchPage<Row, Key>>(
  /** Asks the server for a page. A new identity starts again from the first page, so keep it in useCallback. */
  load: (input: { search: string; after: Key | null }) => Promise<SearchAnswer<Page>>,
  /** False while the list is not on screen: nothing is asked until it is. */
  active = true,
) {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState<Page | null>(null);
  /** The key and first row number of every page from the first to the one on screen. */
  const [places, setPlaces] = useState<Place<Key>[]>([{ key: null, from: 1 }]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const asked = useRef(0);
  const text = useRef('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const ask = useCallback(
    async (to: Place<Key>[]) => {
      if (timer.current) clearTimeout(timer.current);
      const mine = (asked.current += 1);
      setBusy(true);
      let answer: SearchAnswer<Page> | null;
      try {
        answer = await load({ search: text.current, after: to[to.length - 1].key });
      } catch {
        answer = null;
      }
      if (mine !== asked.current) return;
      setBusy(false);
      if (!answer?.ok) {
        setError(answer?.error ?? '');
        return;
      }
      setError(null);
      setPage(answer.value);
      setPlaces(to);
    },
    [load],
  );

  useEffect(() => {
    if (!active) return;
    timer.current = setTimeout(() => void ask([{ key: null, from: 1 }]), 0);
    return () => {
      if (timer.current) clearTimeout(timer.current);
      asked.current += 1; // An answer still on its way belongs to the question before this one.
    };
  }, [ask, active]);

  const here = places[places.length - 1];
  const nextKey = page?.next ?? null;
  return {
    search,
    setSearch: (value: string) => {
      text.current = value;
      setSearch(value);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void ask([{ key: null, from: 1 }]), SEARCH_WAIT_MS);
    },
    /** Enter in the search box: do not wait. */
    searchNow: () => void ask([{ key: null, from: 1 }]),
    /** The page on screen again, after a failure or a change behind it. */
    refresh: () => void ask(places),
    page,
    rows: page?.rows ?? [],
    busy,
    /** null when the last question was answered; '' when it failed without a reason to show. */
    error,
    from: here.from,
    previous: places.length > 1 ? () => void ask(places.slice(0, -1)) : null,
    next: nextKey !== null ? () => void ask([...places, { key: nextKey, from: here.from + (page?.rows.length ?? 0) }]) : null,
  };
}

export type PagedSearch = Pick<
  ReturnType<typeof usePagedSearch<unknown, unknown>>,
  'search' | 'setSearch' | 'searchNow' | 'refresh' | 'page' | 'busy' | 'error' | 'from' | 'previous' | 'next'
>;

/** The search box of a list. */
export function PagedSearchBox({ list, label, placeholder, className, id }: { list: PagedSearch; label: string; placeholder: string; className?: string; id?: string }) {
  return (
    <input
      id={id}
      type="search"
      value={list.search}
      onChange={(e) => {
        e.stopPropagation();
        list.setSearch(e.target.value);
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        list.searchNow();
      }}
      placeholder={placeholder}
      aria-label={label}
      className={cn(inputCls, className)}
    />
  );
}

/** "1 to 20 of 186", Previous and Next. Always drawn, at one height, so a shorter page or a slow answer moves nothing. `outlined`:
 *  "Previous page" and "Next page" as buttons, for a step that has a Next of its own (470dbc9d). */
export function PagedSearchPager({ list, className, outlined = false }: { list: PagedSearch; className?: string; outlined?: boolean }) {
  const t = useTranslations('components.pagedSearch');
  const tPages = useTranslations('pagination');
  const shown = list.page?.rows.length ?? 0;
  const total = list.page?.total;
  return (
    <div className={cn('flex h-9 items-center justify-between gap-3 text-sm', className)}>
      <p role="status" className="min-w-0 truncate text-muted-foreground">
        {list.error !== null ? (
          <span className="text-destructive">
            {list.error || t('failed')}{' '}
            <button type="button" onClick={list.refresh} className="font-medium underline underline-offset-4">
              {t('retry')}
            </button>
          </span>
        ) : !total ? (
          t('loading')
        ) : shown === 0 ? (
          t('none')
        ) : total.capped ? (
          t('rangeCapped', { from: list.from, to: list.from + shown - 1, total: total.count })
        ) : (
          t('range', { from: list.from, to: list.from + shown - 1, total: total.count })
        )}
      </p>
      {outlined ? (
        <div className="flex shrink-0 gap-2">
          <Button type="button" variant="outline" size="sm" disabled={!list.previous} onClick={() => list.previous?.()}>{tPages('previousPage')}</Button>
          <Button type="button" variant="outline" size="sm" disabled={!list.next} onClick={() => list.next?.()}>{tPages('nextPage')}</Button>
        </div>
      ) : (
        <div className="flex shrink-0 gap-4">
          <button type="button" disabled={!list.previous} onClick={() => list.previous?.()} className={pagerStepButtonCls}>
            {t('previous')}
          </button>
          <button type="button" disabled={!list.next} onClick={() => list.next?.()} className={pagerStepButtonCls}>
            {t('next')}
          </button>
        </div>
      )}
    </div>
  );
}
