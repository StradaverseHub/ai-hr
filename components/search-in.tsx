'use client';
/** "Search in": the field to look in, then the words. One component and one set of words for every people list. */
import { useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { btnGhost, inputCls } from '@/components/ui';
import type { PeopleSearchField } from '@/lib/people-search';

export function SearchIn({ fields, defaultField = 'all', defaultQuery = '', label, onChange }: {
  fields: readonly PeopleSearchField[];
  defaultField?: PeopleSearchField;
  defaultQuery?: string;
  /** Names the box: "Search people" on a page, "Search the list" in a panel. */
  label: string;
  /** Without it the two controls are form fields, `in` and `q`. */
  onChange?: (field: PeopleSearchField, query: string) => void;
}) {
  const t = useTranslations('onehr.peopleSearch');
  const [field, setField] = useState(defaultField);
  const [query, setQuery] = useState(defaultQuery);
  const box = useRef<HTMLInputElement>(null);
  const set = (nextField: PeopleSearchField, nextQuery: string) => {
    setField(nextField); setQuery(nextQuery); onChange?.(nextField, nextQuery);
  };
  const placeholder = field !== 'all' ? t(`placeholder.${field}`)
    : t('placeholder.all') + (fields.includes('unit') ? t('andUnit') : '') + (fields.includes('dept') ? t('andDept') : '');
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <select name="in" value={field} onChange={(e) => set(e.target.value as PeopleSearchField, query)} aria-label={t('label')} className={`${inputCls} !w-auto`}>
        {fields.map((f) => <option key={f} value={f}>{t(`field.${f}`)}</option>)}
      </select>
      <input ref={box} type="search" name="q" value={query} onChange={(e) => set(field, e.target.value)} aria-label={label} placeholder={placeholder} className={`${inputCls} !w-auto flex-1`} />
      {query && <button type="button" className={btnGhost} onClick={() => { set(field, ''); box.current?.focus(); }}>{t('clear')}</button>}
    </div>
  );
}
