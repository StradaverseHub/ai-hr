'use client';
/** A count's list, in the shared drawer: title, count, search, and a link where the reader may open the row. */
import { useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Drawer } from '@/components/ui/drawer';
import { SearchIn } from '@/components/search-in';
import { matchesPerson, type PeopleSearchField } from '@/lib/people-search';

export type ListPanelRow = {
  id: string; name: string; code?: string | null; unit?: string | null; note?: string | null; href?: string | null;
  title?: string | null; grade?: string | null; email?: string | null; dept?: string | null;
};

const rowFields: readonly PeopleSearchField[] = ['all', 'name', 'eid', 'unit'];

export function ListPanel({ title, rows, total, fields = rowFields, intro, searchLabel, emptyText, noMatchText, status, onClose }: {
  title: string;
  rows: ListPanelRow[];
  /** The whole count, where the rows are cut off. */
  total?: number;
  /** What "Search in" offers: the fields these rows carry. */
  fields?: readonly PeopleSearchField[];
  intro?: string;
  searchLabel: string;
  emptyText: string;
  noMatchText: string;
  /** Shown instead of the list while it loads or when it could not be read. */
  status?: string;
  onClose: () => void;
}) {
  const t = useTranslations('onehr.adminLists');
  const [search, setSearch] = useState<{ field: PeopleSearchField; query: string }>({ field: 'all', query: '' });
  const shown = rows.filter((r) => matchesPerson(r, search.query, search.field, fields));
  const count = total ?? rows.length;
  return (
    <Drawer open onOpenChange={(open) => { if (!open) onClose(); }} width="narrow" title={status ? title : `${title} (${count})`}>
      {status ? <p role="status" className="text-sm text-muted-foreground">{status}</p> : (
        <div className="space-y-3">
          {intro && <p className="text-sm text-muted-foreground">{intro}</p>}
          {count > rows.length && <p className="text-xs text-muted-foreground">{t('first', { shown: rows.length, total: count })}</p>}
          {rows.length === 0 ? <p className="text-sm text-muted-foreground">{emptyText}</p> : <>
            <SearchIn fields={fields} label={searchLabel} onChange={(field, query) => setSearch({ field, query })} />
            {shown.length === 0 ? <p role="status" className="text-sm text-muted-foreground">{noMatchText}</p> : (
              <ul className="divide-y divide-border rounded-md border border-border">
                {shown.map((r) => (
                  <li key={r.id} className="px-3 py-2 text-sm [overflow-wrap:anywhere]">
                    {r.code && <span className="mr-2 text-muted-foreground">{r.code}</span>}
                    {r.href ? <Link href={r.href} className="font-medium text-primary underline underline-offset-4">{r.name}</Link> : <span className="font-medium">{r.name}</span>}
                    {(r.unit || r.note) && <p className="text-xs text-muted-foreground">{[r.unit, r.note].filter(Boolean).join(' · ')}</p>}
                  </li>
                ))}
              </ul>
            )}
          </>}
        </div>
      )}
    </Drawer>
  );
}
