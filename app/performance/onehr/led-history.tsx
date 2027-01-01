'use client';
/**
 * "History": a closed cycle as the people who led it then read it (Python: the History drawer, /me/history). Released results only, and
 * the database decides both who is listed and what each row carries (app.onehr_history_people). A business unit or group opens on the
 * Talent Box, numbers only; a box opens its people.
 */
import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { inputCls } from '@/components/ui';
import { potentialBands, talentCell, talentCell9 } from '@/packs/performance/onehr/model';
import { fixed1, talentCategoryOrder } from '@/packs/performance/onehr/talent-board-model';
import type { listOnehrHistory } from '@/packs/performance/service';
import { boardColours, categoryPaint } from './talent-board';

type Data = Awaited<ReturnType<typeof listOnehrHistory>>;
type Row = Data['people'][number];
const PAGE = 50;
const columns = ['low', 'mid', 'high'] as const;
const chip = (on: boolean) => `rounded-full border px-3 py-1 text-xs ${on ? 'border-primary bg-primary/10 text-primary' : 'border-border'}`;
/** A box counts only people whose talent status is released, as the status chips do. */
const boxOf = (p: Row) => (p.talent ? talentCell(p) : null);

export function LedHistory({ data, keep }: { data: Data; keep: { cycle?: string; tab?: string } }) {
  const t = useTranslations('onehr.led.history');
  const router = useRouter();
  const wide = data.tab === 'bu' || data.tab === 'bg';
  const [q, setQ] = useState(''), [status, setStatus] = useState(''), [shown, setShown] = useState(PAGE), [view, setView] = useState<'grid' | 'list'>(wide ? 'grid' : 'list'), [box, setBox] = useState('');
  if (!data.cycle || !data.tab) return null;
  const href = (closed: string, role: string | null) => `/performance/led?${new URLSearchParams(Object.entries({ cycle: keep.cycle ?? '', tab: keep.tab ?? '', closed, role: role ?? '' }).filter((e) => !!e[1]))}`;
  const text = q.trim().toLowerCase();
  const rows = data.people.filter((p) => (!box || boxOf(p) === box) && (!status || p.talent === status || p.state === status) && (!text || p.name.toLowerCase().includes(text) || (p.department ?? '').toLowerCase().includes(text)));
  const chips = [...[...talentCategoryOrder].reverse().map((key) => ({ key: key as string, label: key as string, n: data.people.filter((p) => p.talent === key).length })),
    ...(['waiting', 'none'] as const).map((key) => ({ key: key as string, label: t(`state.${key}`), n: data.people.filter((p) => p.state === key).length }))].filter((c) => c.n);
  const released = data.people.filter((p) => p.state === 'released').length, placed = data.people.filter(boxOf).length;
  const share = (n: number) => t('share', { count: n, pct: fixed1(placed ? 100 * n / placed : 0) });
  const show = (next: 'grid' | 'list') => { setView(next); setBox(''); setStatus(''); setQ(''); setShown(PAGE); };
  const list = view === 'list' || !!box;

  return <section aria-labelledby="led-history" className="space-y-4">
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div><h2 id="led-history" className="text-lg font-semibold">{t(`title.${data.tab}`)}</h2>
        <p className="text-sm text-muted-foreground">{t(`sub.${data.tab}`)}{data.cycle.closedOn && <> · {t('closed', { date: data.cycle.closedOn })}</>}</p></div>
      <label className="flex items-center gap-2 text-sm">{t('cycle')}
        <select aria-label={t('cycle')} className={`${inputCls} w-auto`} value={data.cycle.id} onChange={(e) => router.push(href(e.target.value, data.tab))}>
          {data.cycles.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select></label>
    </div>
    <nav aria-label={t('tabsLabel')} className="flex flex-wrap gap-2 border-b border-border pb-2">
      {data.tabs.map((tab) => <Link key={tab.key} href={href(data.cycle!.id, tab.key)} aria-current={tab.key === data.tab ? 'page' : undefined}
        className={`rounded-md px-3 py-1.5 text-sm ${tab.key === data.tab ? 'bg-primary/10 font-medium text-primary' : 'hover:bg-accent'}`}>{t('tab', { label: t(`tabs.${tab.key}`), count: tab.n })}</Link>)}
    </nav>
    {wide && <div role="group" aria-label={t('showAs')} className="flex flex-wrap items-center gap-2">
      {(['grid', 'list'] as const).map((v) => <button key={v} type="button" aria-pressed={view === v} className={chip(view === v)} onClick={() => show(v)}>{t(`view.${v}`)}</button>)}
      <span className="text-sm text-muted-foreground">{t('released', { released, total: data.people.length })}</span>
    </div>}
    {!list && <div className="overflow-x-auto" style={boardColours}><div className="grid min-w-[42rem] grid-cols-[6rem_repeat(3,minmax(0,1fr))] gap-2">
      {[...potentialBands].reverse().map((potential) => <div key={potential} className="contents">
        <span className="self-center text-xs text-muted-foreground">{t(`potential.${potential}`)}<span className="block">{share(data.people.filter((p) => boxOf(p)?.endsWith(`|${potential}`)).length)}</span></span>
        {columns.map((column) => { const key = `${column}|${potential}`, category = talentCell9(column, potential), paint = categoryPaint[category], n = data.people.filter((p) => boxOf(p) === key).length;
          return <button key={key} type="button" disabled={!n} data-history-box={key} aria-label={t('box', { category, count: n })} onClick={() => { setBox(key); setShown(PAGE); }}
            className={`flex min-h-20 flex-col overflow-hidden rounded-lg border border-border text-left ${paint.tint}`}>
            <span className={`w-full px-[9px] py-[5px] text-[0.72rem] font-bold uppercase tracking-[0.03em] text-white ${paint.head}`}>{category}</span>
            <span className="px-[9px] py-2 text-sm tabular-nums">{share(n)}</span></button>; })}
      </div>)}
      <span/>{columns.map((column) => <p key={column} className="text-center text-[0.78rem] text-muted-foreground">{t(`performance.${column}`)}<span className="block">{share(data.people.filter((p) => boxOf(p)?.startsWith(`${column}|`)).length)}</span></p>)}
    </div></div>}
    {list && <>
      {box ? <button type="button" className="text-sm text-primary hover:underline" onClick={() => show('grid')}>{t('back')}</button>
        : chips.length > 0 && <div role="group" aria-label={t('status')} className="flex flex-wrap items-center gap-2">
          {[{ key: '', label: t('all'), n: data.people.length }, ...chips].map((c) => <button key={c.key || 'all'} type="button" aria-pressed={status === c.key} className={chip(status === c.key)} onClick={() => { setStatus(c.key); setShown(PAGE); }}>{c.label} <b>{c.n}</b></button>)}</div>}
      <div className="flex flex-wrap items-center gap-4">
        <input type="search" aria-label={t('search')} placeholder={t('search')} value={q} onChange={(e) => { setQ(e.target.value); setShown(PAGE); }} className={`${inputCls} max-w-xs`}/>
        <span aria-live="polite" className="text-sm text-muted-foreground">{t('shown', { shown: rows.length, total: data.people.length })}</span>
      </div>
      <ul aria-label={t(`title.${data.tab}`)} className="divide-y divide-border rounded-md border border-border">
        {rows.slice(0, shown).map((p) => <li key={p.reviewId} className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm">
          <span><b>{p.name}</b>{p.department && <span className="block text-xs text-muted-foreground">{p.department}</span>}</span>
          {p.state !== 'released' ? <span className="text-muted-foreground">{t(`state.${p.state}`)}</span> : <span className="flex flex-wrap items-center gap-3">
            {p.talent && <b>{p.talent}</b>}{p.performance && <span translate="no" title={t('finalPerformance')}>{p.performance}</span>}
            <span className={p.potential ? '' : 'text-muted-foreground'}>{p.potential ? t(`potential.${p.potential}`) : p.midYear ? t('noPotentialCycle') : t('noPotential')}</span>
            <span className={p.moves ? 'font-medium' : 'text-muted-foreground'}>{t('moves', { count: p.moves ?? 0 })}</span></span>}
        </li>)}
        {!rows.length && <li className="p-5 text-sm text-muted-foreground">{text || status ? t('noMatch') : t('nobody')}</li>}
      </ul>
      {rows.length > shown && <button type="button" className="text-sm text-primary hover:underline" onClick={() => setShown(shown + PAGE)}>{t('more', { count: Math.min(PAGE, rows.length - shown) })}</button>}
    </>}
  </section>;
}
