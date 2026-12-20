'use client';

/**
 * Board 0c726f32 — the "Load Malaysia public holidays" panel on System Configuration > Holiday.
 *
 * 1. Choose the year and Preview: what the load would add, what is already there (same date, same national or state
 *    scope, same name: skipped, never duplicated) and the clashes (same date and scope, another name: listed, never
 *    overwritten).
 * 2. Choose the Holiday Groups to tick the holidays into (ticked by default). National holidays go into every chosen
 *    group; a state holiday only into a group that lists its state.
 * 3. Load: the work runs in the background (core/holiday-pack-load.ts). The page below the frame is drawn again
 *    (redrawPageKeepingFrame, ADR 0181 rule 4) and follows the job until it finishes.
 * The panel holds serialisable props only; every server call is one of the two actions in ./pack-load-actions.
 */
import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ErrorBanner, btnGhost, btnPrimary, inputCls } from '@/components/ui';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';
import {
  previewHolidayPackAction,
  startHolidayPackLoadAction,
  type HolidayPackActionError,
  type HolidayPackPreviewResult,
} from './pack-load-actions';

type Preview = Extract<HolidayPackPreviewResult, { ok: true }>['preview'];
type Row = Preview['add'][number];

export function HolidayPackLoad({ years, defaultYear }: { years: number[]; defaultYear: number }) {
  const t = useTranslations('admin.holidays.packLoad');
  const router = useRouter();
  const [year, setYear] = useState(defaultYear);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [groupIds, setGroupIds] = useState<string[]>([]);
  const [error, setError] = useState<string | undefined>();
  const [pending, startTransition] = useTransition();

  // Literal keys only (test/i18n-coverage.test.ts): one entry per refusal the service can give.
  const errorText = (e: HolidayPackActionError) => {
    switch (e.code) {
      case 'notAdmin': return t('refused.notAdmin');
      case 'noCompany': return t('refused.noCompany');
      case 'noCalendar': return t('refused.noCalendar');
      case 'tooManyGroups': return t('refused.tooManyGroups');
      case 'unknownGroup': return t('refused.unknownGroup');
      case 'running': return t('refused.running');
      default: return e.error;
    }
  };

  const runPreview = () => {
    setError(undefined);
    startTransition(async () => {
      const r = await previewHolidayPackAction(year);
      if (!r.ok) { setPreview(null); setError(errorText(r)); return; }
      setPreview(r.preview);
      setGroupIds(r.preview.groups.map((g) => g.id)); // ticked by default
    });
  };
  const runLoad = () => {
    if (!preview) return;
    setError(undefined);
    startTransition(async () => {
      const r = await startHolidayPackLoadAction(preview.year, groupIds);
      if (!r.ok) { setError(errorText(r)); return; }
      setPreview(null);
      redrawPageKeepingFrame(router);
    });
  };
  const toggle = (id: string) => setGroupIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));
  const canLoad = !!preview && (preview.add.length > 0 || groupIds.length > 0);

  const scope = (r: Row) => r.state ?? t('national');
  const table = (rows: readonly (Row & { existingName?: string })[], withExisting: boolean) => (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
          <tr>
            <th className="px-3 py-2 font-medium">{t('dateColumn')}</th>
            <th className="px-3 py-2 font-medium">{t('nameColumn')}</th>
            <th className="px-3 py-2 font-medium">{t('scopeColumn')}</th>
            {withExisting && <th className="px-3 py-2 font-medium">{t('existingColumn')}</th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((r) => (
            <tr key={`${r.holidayDate}|${r.state ?? ''}`}>
              <td className="whitespace-nowrap px-3 py-1.5 font-mono tabular-nums">{r.holidayDate}</td>
              <td className="px-3 py-1.5">
                <span className="font-medium">{r.name}</span>
                {r.description && <span className="ml-2 text-muted-foreground">{r.description}</span>}
                {r.tentative && (
                  <span className="ml-2 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-amber-700 dark:text-amber-400">
                    {t('tentative')}
                  </span>
                )}
              </td>
              <td className="whitespace-nowrap px-3 py-1.5 text-muted-foreground">{scope(r)}</td>
              {withExisting && <td className="px-3 py-1.5">{r.existingName}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
  const sections = useMemo(() => preview && ([
    { key: 'add', title: t('addTitle', { count: preview.add.length }), rows: preview.add, open: false, existing: false },
    { key: 'already', title: t('alreadyTitle', { count: preview.already.length }), rows: preview.already, open: false, existing: false },
    { key: 'clashes', title: t('clashesTitle', { count: preview.clashes.length }), rows: preview.clashes, open: true, existing: true },
  ] as const), [preview, t]);

  return (
    <div className="space-y-3 p-4" data-testid="holiday-pack-load">
      <p className="text-sm text-muted-foreground">{t('hint')}</p>
      <ErrorBanner message={error} />
      <div className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-sm">
          <span className="font-medium">{t('yearLabel')}</span>
          <select className={inputCls} value={year} onChange={(e) => { setYear(Number(e.target.value)); setPreview(null); }} disabled={pending}>
            {years.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        </label>
        <button type="button" className={btnGhost} onClick={runPreview} disabled={pending}>
          {pending && !preview ? t('previewing') : t('preview', { year })}
        </button>
      </div>

      {preview && sections && (
        <div className="space-y-3" data-testid="holiday-pack-preview">
          <p className="text-sm">
            {t('summary', { add: preview.add.length, already: preview.already.length, clashes: preview.clashes.length })}
          </p>
          {preview.clashes.length > 0 && <p className="text-sm text-amber-700 dark:text-amber-400">{t('clashesHint')}</p>}
          {sections.map((s) => s.rows.length > 0 && (
            <details key={s.key} open={s.open} className="rounded-md border border-border">
              <summary className="cursor-pointer px-3 py-2 text-sm font-medium">{s.title}</summary>
              {table(s.rows, s.existing)}
            </details>
          ))}
          {preview.groups.length > 0 && (
            <fieldset className="space-y-2 rounded-md border border-border p-3">
              <legend className="px-1 text-sm font-medium">{t('groupsLegend')}</legend>
              <p className="text-xs text-muted-foreground">{t('groupsHint')}</p>
              <div className="flex flex-wrap gap-x-4 gap-y-2">
                {preview.groups.map((g) => (
                  <label key={g.id} className="inline-flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={groupIds.includes(g.id)} onChange={() => toggle(g.id)} disabled={pending} />
                    {g.name}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className={btnPrimary} onClick={runLoad} disabled={pending || !canLoad}>
              {pending ? t('loading') : t('load', { count: preview.add.length })}
            </button>
            <button type="button" className={btnGhost} onClick={() => setPreview(null)} disabled={pending}>
              {t('cancel')}
            </button>
            {!canLoad && <span className="text-sm text-muted-foreground">{t('nothingToLoad')}</span>}
          </div>
        </div>
      )}
    </div>
  );
}
