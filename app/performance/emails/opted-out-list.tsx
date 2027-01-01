'use client';
/** Who is out of which email. Read only here: each person's page is where it is changed. */
import { useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { Download } from 'lucide-react';
import { SearchIn } from '@/components/search-in';
import { btnGhost, inputCls, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import { matchesPerson, type PeopleSearchField } from '@/lib/people-search';
import type { OptOutRow } from '@/packs/performance/service';

const FIELDS: readonly PeopleSearchField[] = ['all', 'name', 'eid', 'title', 'grade', 'email', 'unit'];

export function OptedOutList({ rows }: { rows: OptOutRow[] }) {
  const t = useTranslations('onehr.emailPage');
  const kind = useTranslations('onehr.personPage.optOut');
  const f = useFormatter();
  const [show, setShow] = useState<'now' | 'ended' | 'all'>('now');
  const [field, setField] = useState<PeopleSearchField>('all');
  const [query, setQuery] = useState('');
  const day = (d: string) => f.dateTime(new Date(`${d}T00:00:00Z`), { dateStyle: 'medium', timeZone: 'UTC' });
  const time = (at: string) => f.dateTime(new Date(at), { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kuala_Lumpur' });
  const shown = rows.filter((r) => (show === 'all' || r.state === show)
    && (matchesPerson({ ...r, code: r.eid }, query, field, FIELDS)
      || (field === 'all' && r.reason.toLowerCase().includes(query.trim().toLowerCase()))));
  const how = (r: OptOutRow) => r.note === '' ? t('running') : t(`note.${r.note}`, {
    date: r.note === 'endedOnDate' ? day(r.until!) : r.endedAt ? time(r.endedAt) : '', name: r.endBy ?? kind('superAdmin') });
  return (
    <section className="space-y-3">
      <h2 className="text-base font-semibold">{t('outTitle')}</h2>
      <div className="flex flex-wrap items-center gap-2">
        <select value={show} onChange={(e) => setShow(e.target.value as typeof show)} aria-label={t('show')} className={`${inputCls} !w-auto`}>
          <option value="now">{t('showNow')}</option><option value="ended">{t('showEnded')}</option><option value="all">{t('showAll')}</option>
        </select>
        <SearchIn fields={FIELDS} label={t('search')} onChange={(nextField, nextQuery) => { setField(nextField); setQuery(nextQuery); }} />
      </div>
      <div className={`${tableWrapCls} h-80 overflow-y-auto`}>
        <table className="w-full text-sm">
          <thead className={`${theadCls} sticky top-0`}><tr>
            {(['colPerson', 'colStops', 'colUntil', 'colBy', 'colWhy', 'colStatus'] as const).map((c) => <th key={c} className={`${thCls} whitespace-nowrap`}>{t(c)}</th>)}
          </tr></thead>
          <tbody className={tbodyCls}>
            {shown.map((r) => <tr key={r.key} className="align-top [overflow-wrap:anywhere]">
              <td className="px-4 py-2"><p>{r.name}</p><p className="text-xs text-muted-foreground">{[r.eid, r.unit, r.dept].filter(Boolean).join(' · ')}</p></td>
              <td className="px-4 py-2">{r.kinds.map((k) => kind(`kind.${k}`)).join(' + ')}</td>
              <td className="px-4 py-2">{r.until ? day(r.until) : t('untilOn')}</td>
              <td className="px-4 py-2"><p>{r.by ?? kind('superAdmin')}</p><p className="text-xs text-muted-foreground">{time(r.setAt)}</p></td>
              <td className="px-4 py-2">{r.reason}</td>
              <td className="px-4 py-2">{how(r)}</td>
            </tr>)}
            {!shown.length && <tr><td colSpan={6} className="px-4 py-3 text-muted-foreground">{t('nobody')}</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="flex justify-end">
        <a href="/performance/emails/opted-out" className={`${btnGhost} h-8 w-28 justify-center gap-1`}>
          <Download className="size-3.5" aria-hidden />{t('download')}
        </a>
      </div>
    </section>
  );
}
